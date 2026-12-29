import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession, peerCentralSessionFor, clearPeerCentralSession } from "@/lib/central-session";
import { peerFetch } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "@/lib/peer-target";
import { getAllSettings } from "@/db/seed";
import { readBoundedJson } from "@/lib/sync-protocol";
import { withSyncActionGate } from "@/lib/sync-pull-gate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

type SyncEvent = { id: string; action: string; payload: Record<string, unknown>; shiftKey: string };

async function handlePush(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد نسخهٔ محلی شوید" }, { status: 401, headers });
  const role = selfRole();
  const config = await getAllSettings();
  const target = parseConfiguredPeerAddress(peerAddressFor(role, config));
  if (!target) return Response.json({ ok: false, error: "مقصد امن سیستم مقابل تنظیم نشده است" }, { status: 409, headers });
  const session = role === "secondary" ? centralSessionFor(user.key) : peerCentralSessionFor(user.key);
  if (!session) return Response.json({ ok: false, needsConnect: true, error: "برای همگام‌سازی، ابتدا اتصال امن را تأیید کنید" }, { status: 401, headers });

  const parsed = await readBoundedJson(request, 250_000);
  if (parsed.status === "too_large") return Response.json({ ok: false, error: "بستهٔ همگام‌سازی از سقف ۲۵۰ کیلوبایت بیشتر است" }, { status: 413, headers });
  if (parsed.status !== "ok" || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return Response.json({ ok: false, error: "درخواست همگام‌سازی نامعتبر است" }, { status: 400, headers });
  }
  const body = parsed.value as { events?: unknown };
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 5) {
    return Response.json({ ok: false, error: "هر بسته باید بین یک تا پنج ثبت داشته باشد" }, { status: 400, headers });
  }
  const events = body.events as SyncEvent[];
  const ids = new Set<string>();
  const invalidEvent = events.some((event) => {
    if (!event || typeof event !== "object" || !/^[A-Za-z0-9_-]{8,80}$/.test(event.id)
      || typeof event.action !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,79}$/.test(event.action)
      || !event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)
      || event.shiftKey !== user.key || ids.has(event.id)) return true;
    ids.add(event.id);
    return false;
  });
  if (invalidEvent) return Response.json({ ok: false, error: "صف شامل ثبت نامعتبر، تکراری یا متعلق به شیفت دیگری است" }, { status: 400, headers });

  const syncedIds: string[] = [];
  const conflicts: { id: string; error: string }[] = [];
  for (const event of events) {
    try {
      const response = await peerFetch(new URL("/api/actions", target), {
        method: "POST",
        timeoutMs: 30000,
        headers: {
          "content-type": "application/json",
          cookie: session.cookie,
          "idempotency-key": `sync/${event.id}`,
        },
        body: JSON.stringify({ action: event.action, payload: event.payload }),
        expectedFingerprint: config.peerTlsFingerprint,
      });
      if (response.status === 401) {
        if (role === "secondary") clearCentralSession(user.key); else clearPeerCentralSession(user.key);
        return Response.json({ ok: false, needsConnect: true, syncedIds, conflicts, error: "نشست سیستم مقابل منقضی شده؛ اتصال امن را دوباره برقرار کنید" }, { status: 401, headers });
      }
      let data: { ok?: boolean; error?: string } = {};
      try { data = await response.json() as typeof data; } catch { /* treat unreadable status as uncertain */ }
      if (response.ok && data.ok) {
        syncedIds.push(event.id);
      } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        conflicts.push({ id: event.id, error: data.error ?? `سیستم مقابل ثبت را نپذیرفت (${response.status})` });
      } else {
        return Response.json({ ok: false, syncedIds, conflicts, retry: true, error: "پاسخ موقت سیستم مقابل نامشخص است؛ ثبت با همان شناسه دوباره بررسی خواهد شد" }, { status: 503, headers });
      }
    } catch {
      return Response.json({ ok: false, syncedIds, conflicts, retry: true, error: "ارتباط امن قطع شد؛ ثبت‌های تأییدنشده در صف باقی می‌مانند" }, { status: 503, headers });
    }
  }
  return Response.json({ ok: true, syncedIds, conflicts, remainingInBatch: events.length - syncedIds.length }, { headers });
}

export async function POST(request: Request) {
  return withSyncActionGate(() => handlePush(request));
}
