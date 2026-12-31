import { getSessionUser } from "@/lib/auth";
import { getPairToken, hasValidPairToken } from "@/lib/pair-token";
import { ensurePeerUpdateBundle } from "@/lib/peer-update";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/** Announces this node's installed program version + update package fingerprint to the authenticated peer. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  // نشست کاربری، توکن جفت‌سازی، یا دورهٔ راه‌اندازی (هنوز توکنی روی این سیستم ثبت نشده).
  const authorized = Boolean(user) || (await hasValidPairToken(request)) || !(await getPairToken());
  if (!authorized) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });
  try {
    const bundle = await ensurePeerUpdateBundle();
    return Response.json({
      ok: true,
      version: bundle.version,
      sha256: bundle.sha256,
      sizeBytes: bundle.sizeBytes,
      entryCount: bundle.entryCount,
    }, { headers });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "ساخت بستهٔ بروزرسانی ناموفق بود" },
      { status: 500, headers },
    );
  }
}
