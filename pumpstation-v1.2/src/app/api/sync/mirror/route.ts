import { ensureSeed, getAllSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession, peerCentralSessionFor, clearPeerCentralSession } from "@/lib/central-session";
import { applyMirrorPayload } from "@/lib/mirror-apply";
import { buildMirrorPayload, type MirrorPayload } from "@/lib/mirror-payload";
import { ensurePairTrust, getPairToken, hasValidPairToken, machineHeaders } from "@/lib/pair-token";
import { peerFetch } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "@/lib/peer-target";
import { withSyncPullGate } from "@/lib/sync-pull-gate";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

/**
 * GET: payload آینهٔ این سیستم برای سیستم مقابل.
 * پیش‌فرض: پنجرهٔ اخیر (pull دوره‌ای). با ?full=1: همهٔ تاریخچه —
 * فقط «بررسی کامل و یکسان‌سازی» دستی از این حالت استفاده می‌کند.
 */
export async function GET(request: Request) {
  const user = await getSessionUser();
  // نشست کاربری یا توکن جفت‌سازی ماشینی (بدون PIN) هر دو معتبرند.
  if (!user && !(await hasValidPairToken(request))) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });

  const full = new URL(request.url).searchParams.get("full") === "1";
  const payload = await buildMirrorPayload(full);
  return Response.json({ ok: true, mirror: payload });
}

export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });

  // Bidirectional mirror pull: each node fetches the peer's payload with its
  // own peer session and upserts it locally, exclusively vs local writes.
  return withSyncPullGate(async () => {
    await ensureSeed();
    const role = selfRole();
    const cfg = await getAllSettings();
    const target = parseConfiguredPeerAddress(peerAddressFor(role, cfg));
    if (!target) {
      return Response.json({ ok: false, error: "نشانی سیستم مقابل تنظیم نشده است" }, { status: 400 });
    }
    const fingerprint = cfg.peerTlsFingerprint || undefined;
    let pairToken = await getPairToken();
    if (!pairToken && fingerprint) pairToken = (await ensurePairTrust(target, fingerprint))?.token ?? "";
    const session = pairToken ? null : (role === "secondary" ? centralSessionFor(user.key) : peerCentralSessionFor(user.key));
    if (!pairToken && !session) {
      return Response.json({ ok: false, needsAuth: true, error: "نشست سیستم مقابل آماده نیست" }, { status: 401 });
    }
    const authHeaders = machineHeaders(pairToken, session?.cookie ?? "");

    let response;
    try {
      response = await peerFetch(new URL("/api/sync/mirror", target), {
        method: "GET",
        timeoutMs: 25_000,
        headers: authHeaders,
        expectedFingerprint: fingerprint,
      });
    } catch {
      return Response.json({ ok: false, transient: true, error: "دسترسی به سیستم اصلی برقرار نشد" }, { status: 502 });
    }

    if (response.status === 401 || response.status === 403) {
      if (!pairToken) {
        if (role === "secondary") clearCentralSession(user.key); else clearPeerCentralSession(user.key);
      }
      return Response.json({ ok: false, needsAuth: true, error: pairToken ? "توکن جفت‌سازی دو سیستم هم‌خوان نیست؛ از پنل اتصال جفت‌سازی خودکار را بزنید" : "نشست سیستم مقابل منقضی شد" }, { status: 401 });
    }
    if (!response.ok) {
      return Response.json({ ok: false, transient: true, error: "دریافت داده‌ها از سیستم مقابل ناموفق بود" }, { status: 502 });
    }

    const body = (await response.json()) as { ok?: boolean; mirror?: MirrorPayload };
    if (!body?.ok || !body.mirror || body.mirror.version !== APP_VERSION) {
      return Response.json({ ok: false, error: "نسخه یا ساختار دادهٔ سیستم مقابل هم‌خوان نیست" }, { status: 409 });
    }

    const applied = await applyMirrorPayload(body.mirror);
    return Response.json({ ok: true, syncMode: role === "primary" ? "pull" : "mirror", syncedAt: new Date().toISOString(), applied });
  });
}
