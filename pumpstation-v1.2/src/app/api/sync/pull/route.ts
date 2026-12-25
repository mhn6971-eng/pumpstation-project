import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

/**
 * The primary is the authoritative store; the secondary only submits its
 * queued entries. There is no valid full-pull operation on either node. Keep
 * this endpoint fail-closed so stale clients cannot replace local data.
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401, headers });
  if (user.role !== "admin") return Response.json({ ok: false, error: "دسترسی مدیر لازم است" }, { status: 403, headers });
  return Response.json({
    ok: false,
    error: "دریافت و جایگزینی کامل اطلاعات غیرفعال است؛ سیستم دوم فقط ثبت‌های صف‌شده را به سیستم اصلی می‌فرستد.",
  }, { status: 410, headers });
}
