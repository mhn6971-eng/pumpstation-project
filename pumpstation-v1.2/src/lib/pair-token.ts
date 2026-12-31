import { randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { peerFetch } from "./peer-fetch.ts";

/**
 * توکن جفت‌سازی ماشینی بین دو سیستم.
 *
 * ارتباط سرور-به-سرور (آپدیت خودکار، pull آینه، یکسان‌سازی کامل) نباید به
 * نشست کاربری و PIN اپراتور وابسته باشد؛ وگرنه تا وقتی کسی روی سیستم مقابل
 * وارد نشده، آپدیت و سینک گیر می‌کنند. به‌جای آن، هنگام جفت‌سازی یک توکن
 * تصادفی بلند بین دو سیستم ردوبدل و فقط روی همان دو دستگاه ذخیره می‌شود
 * (کلید pairToken در جدول settings؛ در فهرست کلیدهای امنِ همگام‌شونده نیست
 * و هیچ‌وقت به سیستم مقابل replicate نمی‌شود).
 *
 * برقراری: اولین طرفی که تماس می‌گیرد توکن پیشنهادی می‌فرستد؛ طرف مقابل اگر
 * توکنی ندارد همان را می‌پذیرد و ذخیره می‌کند (set-if-absent روی لینک HTTPS
 * پین‌شده با اثر انگشت گواهی). اگر توکن موجود باشد فقط با ارائهٔ همان توکن
 * تأیید می‌شود؛ بازنشانی فقط با نشست مدیر همان سیستم ممکن است.
 * کانال همچنان محدود به IP خصوصی + اثر انگشت پین‌شدهٔ TLS است.
 */
export const PAIR_TOKEN_HEADER = "x-pumpstation-pair-token";
const PAIR_TOKEN_KEY = "pairToken";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export function isValidPairToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export async function getPairToken(): Promise<string> {
  try {
    const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, PAIR_TOKEN_KEY)).limit(1);
    return isValidPairToken(row?.value) ? row.value : "";
  } catch {
    return "";
  }
}

export async function setPairToken(token: string): Promise<void> {
  if (!isValidPairToken(token)) return;
  await db
    .insert(settings)
    .values({ key: PAIR_TOKEN_KEY, value: token as never })
    .onConflictDoUpdate({ target: settings.key, set: { value: token as never } });
}

export function newPairToken(): string {
  return randomBytes(32).toString("hex");
}

export function pairTokenMatches(presented: string | null | undefined, expected: string): boolean {
  if (!presented || !expected) return false;
  const a = Buffer.from(presented, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** آیا این درخواست هدر توکن جفت‌سازی معتبر دارد؟ */
export async function hasValidPairToken(request: Request): Promise<boolean> {
  const presented = request.headers.get(PAIR_TOKEN_HEADER);
  if (!presented) return false;
  const expected = await getPairToken();
  return pairTokenMatches(presented, expected);
}

/**
 * برقراری/خواندن توکن مشترک با سیستم مقابل (بدون PIN کاربر).
 * اگر توکن محلی هست همان برگردانده می‌شود؛ وگرنه توکن تازه‌ای پیشنهاد و روی
 * سیستم مقابل ثبت (set-if-absent) و توکن نهایی ذخیره می‌شود.
 * روی نسخه‌های قدیمی بدون این اندپوینت، null برمی‌گردد تا فراخواننده به
 * نشست کاربری (PIN) برگردد.
 */
export async function ensurePairTrust(target: URL, fingerprint: string): Promise<{ token: string } | null> {
  const local = await getPairToken();
  if (local) return { token: local };
  if (!fingerprint) return null;
  const candidate = newPairToken();
  try {
    const response = await peerFetch(new URL("/api/sync/pair/token", target), {
      method: "POST",
      timeoutMs: 10_000,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: candidate }),
      expectedFingerprint: fingerprint,
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { ok?: boolean; token?: unknown };
    if (!body?.ok || !isValidPairToken(body.token)) return null;
    await setPairToken(body.token);
    return { token: body.token };
  } catch {
    return null;
  }
}

/** هدرهای ارتباط ماشین‌به‌ماشین: توکن جفت‌سازی اگر هست، وگرنه کوکی نشست (سازگاری با همتای قدیمی). */
export function machineHeaders(pairToken: string, cookie: string): Record<string, string> {
  if (pairToken) return { [PAIR_TOKEN_HEADER]: pairToken };
  if (cookie) return { cookie };
  return {};
}
