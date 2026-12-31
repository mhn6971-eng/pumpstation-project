import { ensureSeed, getAllSettings, saveSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { setCentralSession, setPeerCentralSession } from "@/lib/central-session";
import { getPairToken, isValidPairToken, newPairToken, PAIR_TOKEN_HEADER, setPairToken } from "@/lib/pair-token";
import { peerFetch, resolveAndProbePeer } from "@/lib/peer-fetch";
import { readBoundedJson } from "@/lib/sync-protocol";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json({ ok: false, error: "فقط مدیر فنی می‌تواند جفت‌سازی دو سیستم را ثبت کند" }, { status: 403 });
  }

  const parsed = await readBoundedJson(request, 8 * 1024);
  if (parsed.status === "too_large") return Response.json({ ok: false, error: "حجم درخواست بیش از حد مجاز است" }, { status: 413 });
  if (parsed.status === "invalid" || !parsed.value || typeof parsed.value !== "object") {
    return Response.json({ ok: false, error: "بدنهٔ درخواست نامعتبر است" }, { status: 400 });
  }

  const body = parsed.value as { address?: unknown; pin?: unknown; totp?: unknown };
  const rawAddress = typeof body.address === "string" ? body.address.trim().slice(0, 120) : "";
  if (!rawAddress) {
    return Response.json({ ok: false, error: "آدرس IP سیستم مقابل را وارد کنید (مثلاً 192.168.1.10)" }, { status: 400 });
  }

  await ensureSeed();
  const httpsPort = Number(process.env.PUMPSTATION_HTTPS_PORT || 3443);
  const probed = await resolveAndProbePeer(rawAddress, Number.isInteger(httpsPort) && httpsPort > 0 ? httpsPort : 3443);
  if (!probed) {
    return Response.json(
      { ok: false, error: "اتصال HTTPS به این آدرس برقرار نشد. مطمئن شوید برنامه روی سیستم مقابل باز است و در یک شبکه هستید." },
      { status: 502 },
    );
  }

  const isSecondary = process.env.PUMPSTATION_NODE_ROLE === "secondary";
  if (isSecondary) {
    await saveSettings({ system1Address: probed.origin, peerTlsFingerprint: probed.fingerprint });
  } else {
    await saveSettings({ system2Address: probed.origin, peerTlsFingerprint: probed.fingerprint });
  }

  let sessionReady = false;
  let confirmedCookie = "";
  const pin = typeof body.pin === "string" ? body.pin.trim() : "";
  const totp = typeof body.totp === "string" ? body.totp.trim() : "";
  if (/^\d{4,12}$/.test(pin)) {
    try {
      const cfg = await getAllSettings();
      const authRes = await peerFetch(new URL("/api/auth", probed.origin), {
        method: "POST",
        timeoutMs: 8000,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: user.key, pin, ...(totp ? { totp } : {}) }),
        expectedFingerprint: cfg.peerTlsFingerprint,
      });
      if (authRes.ok) {
        const setCookie = authRes.headers.get("set-cookie") ?? "";
        const cookie = setCookie.split(/,(?=\s*ps_session=)/i).map((p) => p.trim()).find((p) => p.startsWith("ps_session="))?.split(";")[0];
        if (cookie) {
          const authData = await authRes.json() as { expiresAt?: number };
          const sessionValue = {
            cookie,
            expiresAt: Number(authData.expiresAt) || Date.now() + 8 * 60 * 60 * 1000,
          };
          if (isSecondary) setCentralSession(user.key, sessionValue);
          else setPeerCentralSession(user.key, sessionValue);
          sessionReady = true;
          confirmedCookie = cookie;
        }
      }
    } catch {
      sessionReady = false;
    }
  }

  // برقراری توکن جفت‌سازی ماشینی روی لینک پین‌شده؛ از این پس آپدیت و سینک
  // خودکار بدون PIN کاربر انجام می‌شود. تلاشی و بی‌اثر بر نتیجهٔ جفت‌سازی.
  let pairTokenReady = false;
  try {
    const localToken = await getPairToken();
    const candidate = localToken || newPairToken();
    const tokenHeaders: Record<string, string> = { "content-type": "application/json" };
    if (localToken) tokenHeaders[PAIR_TOKEN_HEADER] = localToken;
    let tokenRes = await peerFetch(new URL("/api/sync/pair/token", probed.origin), {
      method: "POST",
      timeoutMs: 8000,
      headers: tokenHeaders,
      body: JSON.stringify({ token: candidate }),
      expectedFingerprint: probed.fingerprint,
    }).catch(() => null);
    if (tokenRes && !tokenRes.ok && tokenRes.status === 401 && confirmedCookie) {
      // توکن‌های دو طرف ناهم‌خوان‌اند؛ با نشست مدیرِ همتا (PIN داده‌شده) بازنشانی می‌شود.
      tokenRes = await peerFetch(new URL("/api/sync/pair/token", probed.origin), {
        method: "POST",
        timeoutMs: 8000,
        headers: { "content-type": "application/json", cookie: confirmedCookie },
        body: JSON.stringify({ token: candidate, forceReset: true }),
        expectedFingerprint: probed.fingerprint,
      }).catch(() => null);
    }
    if (tokenRes?.ok) {
      const tokenBody = await tokenRes.json() as { token?: unknown };
      if (isValidPairToken(tokenBody.token)) {
        await setPairToken(tokenBody.token);
        pairTokenReady = true;
      }
    }
  } catch { /* token establishment is retried lazily by sync/update flows */ }

  return Response.json({
    ok: true,
    origin: probed.origin,
    version: probed.version,
    matchesVersion: probed.version === APP_VERSION,
    fingerprint: probed.fingerprint,
    sessionReady,
    pairTokenReady,
  });
}
