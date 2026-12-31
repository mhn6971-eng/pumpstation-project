import { getAllSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession, clearPeerCentralSession, peerCentralSessionFor } from "@/lib/central-session";
import { ensurePairTrust, getPairToken } from "@/lib/pair-token";
import { applyPeerUpdate, PeerUpdateError } from "@/lib/peer-update";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "@/lib/peer-target";
import { readBoundedJson } from "@/lib/sync-protocol";
import { withSyncActionGate } from "@/lib/sync-pull-gate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/**
 * Receiver side: when the peer node announces a strictly newer program
 * version, download its update package over the pinned HTTPS peer link,
 * verify SHA-256 + ZIP structure, stage it outside the app folder and launch
 * the proven Windows updater detached (the updater stops this server,
 * swaps the app, rebuilds and relaunches). Suppressed by the per-node
 * peerAutoUpdate setting unless an admin forces it from the sync panel.
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });

  const parsed = await readBoundedJson(request, 8 * 1024);
  const body = parsed.status === "ok" && parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)
    ? parsed.value as { force?: unknown }
    : {};
  const force = body.force === true;
  if (force && user.role !== "admin") {
    return Response.json({ ok: false, error: "دریافت اجباری بروزرسانی فقط با حساب مدیر ممکن است" }, { status: 403, headers });
  }

  return withSyncActionGate(async () => {
    const role = selfRole();
    const cfg = await getAllSettings();
    if (!force && cfg.peerAutoUpdate === false) {
      return Response.json({ ok: true, outcome: "disabled" }, { headers });
    }
    const target = parseConfiguredPeerAddress(peerAddressFor(role, cfg));
    if (!target) return Response.json({ ok: false, error: "نشانی سیستم مقابل تنظیم نشده است" }, { status: 409, headers });
    if (!cfg.peerTlsFingerprint) return Response.json({ ok: false, error: "اثر انگشت TLS سیستم مقابل ثبت نشده است" }, { status: 409, headers });
    let pairToken = await getPairToken();
    if (!pairToken) pairToken = (await ensurePairTrust(target, cfg.peerTlsFingerprint))?.token ?? "";
    const session = pairToken ? null : (role === "secondary" ? centralSessionFor(user.key) : peerCentralSessionFor(user.key));
    if (!pairToken && !session) {
      return Response.json({ ok: false, needsConnect: true, error: "اعتماد ماشینی به سیستم مقابل آماده نیست؛ از پنل اتصال جفت‌سازی خودکار را بزنید" }, { status: 401, headers });
    }
    try {
      const result = await applyPeerUpdate({ target, fingerprint: cfg.peerTlsFingerprint, cookie: session?.cookie ?? "", pairToken, force });
      return Response.json({ ok: true, ...result }, { headers });
    } catch (error) {
      if (error instanceof PeerUpdateError) {
        if (error.status === 401) {
          if (role === "secondary") clearCentralSession(user.key); else clearPeerCentralSession(user.key);
        }
        return Response.json(
          { ok: false, error: error.message, ...(error.status === 401 ? { needsConnect: true } : {}) },
          { status: error.status, headers },
        );
      }
      return Response.json({ ok: false, error: "دریافت بروزرسانی از سیستم مقابل ناموفق بود" }, { status: 500, headers });
    }
  });
}
