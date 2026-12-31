import { getSessionUser } from "@/lib/auth";
import { applyMirrorPayload } from "@/lib/mirror-apply";
import { MIRROR_COLLECTIONS, type MirrorPayload } from "@/lib/mirror-payload";
import { hasValidPairToken } from "@/lib/pair-token";
import { readBoundedJson } from "@/lib/sync-protocol";
import { withSyncPullGate } from "@/lib/sync-pull-gate";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/**
 * دریافت payload کامل از سیستم مقابل در جریان «یکسان‌سازی کامل» و اعمال آن.
 * فقط با نشست معتبر مدیر؛ نسخه باید دقیقاً برابر نسخهٔ این سیستم باشد؛
 * مجموعه‌های غایب در payload خالی فرض می‌شوند تا payload ناقص خرابی نسازد.
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  // نشست مدیر همین سیستم، یا توکن جفت‌سازی ماشینی سیستم مقابل (بدون PIN).
  const tokenOk = await hasValidPairToken(request);
  if (!tokenOk) {
    if (!user) return Response.json({ ok: false, code: "needs_auth", error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });
    if (user.role !== "admin") {
      return Response.json({ ok: false, code: "admin_required", error: "یکسان‌سازی کامل فقط با حساب مدیر انجام می‌شود." }, { status: 403, headers });
    }
  }

  const parsed = await readBoundedJson(request, 300_000_000);
  if (parsed.status === "too_large") return Response.json({ ok: false, code: "too_large", error: "بستهٔ یکسان‌سازی از سقف مجاز بزرگ‌تر است." }, { status: 413, headers });
  if (parsed.status !== "ok" || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return Response.json({ ok: false, code: "protocol", error: "درخواست یکسان‌سازی نامعتبر است." }, { status: 400, headers });
  }

  const rawMirror = (parsed.value as { mirror?: unknown }).mirror;
  if (!rawMirror || typeof rawMirror !== "object" || Array.isArray(rawMirror)) {
    return Response.json({ ok: false, code: "protocol", error: "بستهٔ یکسان‌سازی داده ندارد." }, { status: 400, headers });
  }
  const mirror = rawMirror as MirrorPayload;
  if (mirror.version !== APP_VERSION) {
    return Response.json(
      {
        ok: false,
        code: "version_mismatch",
        peerVersion: typeof mirror.version === "string" ? mirror.version : "",
        localVersion: APP_VERSION,
        error: "نسخهٔ سیستم فرستنده با این سیستم یکسان نیست؛ ابتدا هر دو را به نسخهٔ جاری برسانید.",
      },
      { status: 409, headers },
    );
  }
  for (const name of MIRROR_COLLECTIONS) {
    if (!Array.isArray(mirror[name])) (mirror as unknown as Record<string, unknown>)[name] = [];
  }

  try {
    const applied = await withSyncPullGate(() => applyMirrorPayload(mirror));
    return Response.json({ ok: true, applied }, { headers });
  } catch {
    return Response.json({ ok: false, code: "apply_failed", error: "اعمال داده‌های دریافتی روی این سیستم ناموفق بود؛ هیچ تغییری ناقص اعمال نشد." }, { status: 500, headers });
  }
}
