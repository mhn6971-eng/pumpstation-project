import { getSessionUser } from "@/lib/auth";
import { peerFetch } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress } from "@/lib/peer-target";
import { getAllSettings } from "@/db/seed";
import { setCentralSession } from "@/lib/central-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

type LoginResult = { ok?: boolean; error?: string; needsTotp?: boolean; expiresAt?: number };

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد نسخهٔ محلی شوید" }, { status: 401, headers });
  if (process.env.PUMPSTATION_NODE_ROLE !== "secondary") return Response.json({ ok: false, error: "این قابلیت فقط روی سیستم دوم فعال است" }, { status: 404, headers });
  const config = await getAllSettings();
  const target = parseConfiguredPeerAddress(config.system1Address || process.env.PUMPSTATION_PRIMARY_URL || "");
  if (!target) return Response.json({ ok: false, error: "مقصد امن سیستم اصلی تنظیم نشده است" }, { status: 409, headers });

  let body: { pin?: unknown; totp?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return Response.json({ ok: false, error: "درخواست نامعتبر است" }, { status: 400, headers }); }
  const pin = typeof body.pin === "string" ? body.pin : "";
  const totp = typeof body.totp === "string" ? body.totp : "";
  if (!/^\d{4}$/.test(pin) || (totp && !/^\d{6}$/.test(totp))) return Response.json({ ok: false, error: "PIN باید چهار رقم و کد دوعاملی شش رقم باشد" }, { status: 400, headers });

  let cookie: string | undefined;
  let expiresAt: number;
  try {
    const response = await peerFetch(new URL("/api/auth", target), {
      method: "POST",
      timeoutMs: 12000,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: user.key, pin, ...(totp ? { totp } : {}) }),
      expectedFingerprint: config.peerTlsFingerprint,
    });
    const data = await response.json() as LoginResult;
    if (!response.ok || !data.ok) {
      return Response.json({ ok: false, error: data.error ?? "ورود به سیستم اصلی ناموفق بود", needsTotp: Boolean(data.needsTotp) }, { status: response.status, headers });
    }
    const setCookie = response.headers.get("set-cookie") ?? "";
    cookie = setCookie.split(/,(?=\s*ps_session=)/i).map((part) => part.trim()).find((part) => part.startsWith("ps_session="))?.split(";")[0];
    if (!cookie) return Response.json({ ok: false, error: "نشست امن از سیستم اصلی دریافت نشد" }, { status: 502, headers });
    expiresAt = Number(data.expiresAt) || Date.now() + 365 * 24 * 60 * 60 * 1000;
  } catch {
    return Response.json({ ok: false, error: "اتصال HTTPS به سیستم اصلی برقرار نشد؛ گواهی امن و فایروال را بررسی کنید" }, { status: 502, headers });
  }

  try {
    const persisted = setCentralSession(user.key, { cookie, expiresAt });
    return Response.json({ ok: true, user: user.key, expiresAt, persistent: persisted }, { headers });
  } catch {
    return Response.json({ ok: false, error: "نشست دریافت شد اما روی این دستگاه به‌صورت امن ذخیره نشد؛ فضای دیسک و مجوز پوشهٔ داده را بررسی کنید" }, { status: 500, headers });
  }
}
