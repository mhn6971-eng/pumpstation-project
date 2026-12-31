import { getSessionUser } from "@/lib/auth";
import { getPairToken, isValidPairToken, newPairToken, pairTokenMatches, setPairToken } from "@/lib/pair-token";
import { readBoundedJson } from "@/lib/sync-protocol";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/**
 * برقراری توکن جفت‌سازی ماشینی (بدون PIN کاربر):
 * - توکنی ثبت نشده: توکن پیشنهادی درخواست (یا یکی تازه) ثبت و برگردانده می‌شود.
 * - توکن ثبت شده و ارائه‌شده همان است: تأیید و همان توکن برگردانده می‌شود.
 * - توکن ثبت شده و ارائه‌شده فرق دارد: فقط با نشست مدیر همین سیستم بازنشانی می‌شود.
 * فراخوانی فقط روی لینک HTTPS پین‌شده (اثر انگشت گواهی) از سمت سیستم مقابل انجام می‌شود.
 */
export async function POST(request: Request) {
  const parsed = await readBoundedJson(request, 8 * 1024);
  if (parsed.status === "too_large") return Response.json({ ok: false, error: "حجم درخواست بیش از حد مجاز است" }, { status: 413, headers });
  if (parsed.status !== "ok" || !parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
    return Response.json({ ok: false, error: "درخواست نامعتبر است" }, { status: 400, headers });
  }
  const body = parsed.value as { token?: unknown; forceReset?: unknown };
  const presented = typeof body.token === "string" ? body.token : "";

  const existing = await getPairToken();
  if (existing) {
    if (pairTokenMatches(presented, existing)) {
      return Response.json({ ok: true, token: existing }, { headers });
    }
    if (body.forceReset === true) {
      const user = await getSessionUser();
      if (user?.role === "admin") {
        const fresh = newPairToken();
        await setPairToken(fresh);
        return Response.json({ ok: true, token: fresh }, { headers });
      }
    }
    return Response.json({ ok: false, error: "توکن جفت‌سازی دو سیستم هم‌خوان نیست؛ از پنل اتصال جفت‌سازی خودکار را بزنید" }, { status: 401, headers });
  }

  const candidate = isValidPairToken(presented) ? presented : newPairToken();
  await setPairToken(candidate);
  return Response.json({ ok: true, token: candidate }, { headers });
}
