import { ensureSeed, getAllSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession, peerCentralSessionFor, clearPeerCentralSession } from "@/lib/central-session";
import { applyMirrorPayload } from "@/lib/mirror-apply";
import { buildMirrorPayload, mirrorPayloadCounts, type MirrorPayload } from "@/lib/mirror-payload";
import { ensurePairTrust, getPairToken, hasValidPairToken, machineHeaders } from "@/lib/pair-token";
import { peerFetch, type PeerFetchResponse } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "@/lib/peer-target";
import { diffManifests, manifestFromMirror, manifestsEqual, type SyncManifest } from "@/lib/sync-manifest";
import { withSyncPullGate } from "@/lib/sync-pull-gate";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "cache-control": "no-store" };

const MANIFEST_TIMEOUT_MS = 90_000;
const TRANSFER_TIMEOUT_MS = 180_000;
const MAX_TRANSFER_BYTES = 300_000_000;
const MAX_MANIFEST_BYTES = 4_000_000;

function peerErrorCode(error: unknown): "fingerprint_mismatch" | "peer_timeout" | "peer_unreachable" {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("گواهی")) return "fingerprint_mismatch";
  if (message.includes("زمان") || (error instanceof Error && error.name === "TimeoutError")) return "peer_timeout";
  return "peer_unreachable";
}

function peerErrorMessage(code: ReturnType<typeof peerErrorCode>, action: string): string {
  if (code === "fingerprint_mismatch") {
    return "گواهی امنیتی سیستم مقابل با گواهی ذخیره‌شده هم‌خوانی ندارد؛ در پنل اتصال یک‌بار «جستجوی خودکار» یا جفت‌سازی با IP را بزنید تا اثر انگشت تازه ذخیره شود، بعد دوباره بررسی کنید.";
  }
  if (code === "peer_timeout") return "پاسخ سیستم مقابل دیر رسید؛ باز بودن برنامهٔ سیستم مقابل و شبکهٔ محلی را بررسی کنید و دوباره تلاش کنید.";
  return `${action}؛ دسترسی به سیستم مقابل برقرار نشد. نشانی IP در پنل اتصال، باز بودن برنامهٔ سیستم مقابل و شبکهٔ محلی را بررسی کنید.`;
}

type ManifestFetch =
  | { ok: true; manifest: SyncManifest }
  | { ok: false; code: string; status: number; error: string };

async function fetchPeerManifest(target: URL, authHeaders: Record<string, string>, fingerprint: string | undefined): Promise<ManifestFetch> {
  let response: PeerFetchResponse;
  try {
    response = await peerFetch(new URL("/api/sync/reconcile", target), {
      method: "GET",
      timeoutMs: MANIFEST_TIMEOUT_MS,
      maxResponseBytes: MAX_MANIFEST_BYTES,
      headers: authHeaders,
      expectedFingerprint: fingerprint,
    });
  } catch (error) {
    const code = peerErrorCode(error);
    return { ok: false, code, status: 502, error: peerErrorMessage(code, "دریافت وضعیت سیستم مقابل ناموفق بود") };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, code: "needs_auth", status: 401, error: "اعتماد ماشینی به سیستم مقابل برقرار نیست؛ از پنل اتصال جفت‌سازی خودکار را بزنید یا اتصال امن را تأیید کنید." };
  }
  if (!response.ok) {
    return { ok: false, code: "peer_unreachable", status: 502, error: "دریافت وضعیت یکسان‌سازی از سیستم مقابل ناموفق بود؛ دوباره تلاش کنید." };
  }
  try {
    const body = (await response.json()) as { ok?: boolean; manifest?: SyncManifest };
    if (!body?.ok || !body.manifest || typeof body.manifest.version !== "string" || !body.manifest.collections) {
      return { ok: false, code: "protocol", status: 502, error: "پاسخ سیستم مقابل ساختار معتبر ندارد؛ هر دو سیستم باید دقیقاً یک نسخه باشند." };
    }
    return { ok: true, manifest: body.manifest };
  } catch {
    return { ok: false, code: "protocol", status: 502, error: "پاسخ سیستم مقابل خوانا نبود؛ هر دو سیستم باید دقیقاً یک نسخه باشند." };
  }
}

/** مانیفست این سیستم (همهٔ تاریخچه) — سیستم مقابل برای مقایسهٔ «همهٔ موارد» می‌خواند. نشست کاربری یا توکن جفت‌سازی هر دو معتبرند. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user && !(await hasValidPairToken(request))) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });
  const payload = await buildMirrorPayload(true);
  return Response.json({ ok: true, manifest: manifestFromMirror(payload) }, { headers });
}

/**
 * بررسی کامل و یکسان‌سازی دوطرفهٔ همهٔ موارد:
 * ۱) مانیفست دو سیستم مقایسه می‌شود (تعداد + هش هر ۱۸ مجموعه، روی همهٔ تاریخچه).
 * ۲) اگر متفاوت باشند: payload کامل سیستم مقابل دریافت و روی این سیستم اعمال می‌شود،
 *    سپس payload کامل این سیستم به سیستم مقابل فرستاده و آنجا اعمال می‌شود.
 * ۳) مانیفست سیستم مقابل دوباره خوانده و نتیجهٔ نهایی راستی‌آزمایی می‌شود.
 * ارتباط ماشین‌به‌ماشین با توکن جفت‌سازی است (بدون PIN)؛ نشست کاربری فقط مسیر
 * سازگاری با همتای قدیمی است. اجرای همزمان از هر دو طرف قفل نمی‌شود: گیت
 * انحصاری فقط دور اعمال محلی گرفته می‌شود، نه دور رفت‌وبرگشت شبکه.
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401, headers });
  if (user.role !== "admin") {
    return Response.json({ ok: false, code: "admin_required", error: "بررسی کامل و یکسان‌سازی فقط با حساب مدیر انجام می‌شود." }, { status: 403, headers });
  }

  await ensureSeed();
  const role = selfRole();
  const cfg = await getAllSettings();
  const target = parseConfiguredPeerAddress(peerAddressFor(role, cfg));
  if (!target) {
    return Response.json(
      { ok: false, code: "not_configured", error: "نشانی سیستم مقابل تنظیم نشده است؛ ابتدا در پنل اتصال IP سیستم مقابل را ذخیره یا جفت‌سازی کنید." },
      { status: 400, headers },
    );
  }
  const fingerprint = cfg.peerTlsFingerprint || undefined;
  let pairToken = await getPairToken();
  if (!pairToken && fingerprint) pairToken = (await ensurePairTrust(target, fingerprint))?.token ?? "";
  const session = pairToken ? null : (role === "secondary" ? centralSessionFor(user.key) : peerCentralSessionFor(user.key));
  if (!pairToken && !session) {
    return Response.json(
      { ok: false, code: "needs_auth", error: "اعتماد ماشینی به سیستم مقابل آماده نیست؛ ابتدا در پنل اتصال جفت‌سازی خودکار را بزنید یا اتصال امن را با PIN مدیر تأیید کنید." },
      { status: 401, headers },
    );
  }
  const authHeaders = machineHeaders(pairToken, session?.cookie ?? "");
  const clearSession = () => {
    if (pairToken) return;
    if (role === "secondary") clearCentralSession(user.key); else clearPeerCentralSession(user.key);
  };
  const authDenied = (received?: Record<string, number>) => {
    if (pairToken) {
      return Response.json({ ok: false, code: "pair_token_invalid", ...(received ? { received } : {}), error: "توکن جفت‌سازی دو سیستم هم‌خوان نیست؛ از پنل اتصال یک‌بار «جفت‌سازی خودکار» را بزنید." }, { status: 401, headers });
    }
    clearSession();
    return Response.json({ ok: false, code: "needs_auth", ...(received ? { received } : {}), error: "نشست سیستم مقابل منقضی شد؛ اتصال امن را دوباره با PIN مدیر برقرار کنید." }, { status: 401, headers });
  };

  // ۱) مانیفست سیستم مقابل
  const peerManifestResult = await fetchPeerManifest(target, authHeaders, fingerprint);
  if (!peerManifestResult.ok) {
    if (peerManifestResult.code === "needs_auth") return authDenied();
    return Response.json({ ok: false, code: peerManifestResult.code, error: peerManifestResult.error }, { status: peerManifestResult.status, headers });
  }
  const peerManifest = peerManifestResult.manifest;
  if (peerManifest.version !== APP_VERSION) {
    return Response.json(
      {
        ok: false,
        code: "version_mismatch",
        peerVersion: peerManifest.version,
        localVersion: APP_VERSION,
        error: `نسخهٔ سیستم مقابل ${peerManifest.version} و نسخهٔ این سیستم ${APP_VERSION} است. یکسان‌سازی کامل فقط وقتی انجام می‌شود که هر دو سیستم دقیقاً یک نسخه باشند؛ ابتدا هر دو را به نسخهٔ ${APP_VERSION} برسانید (آپدیت خودکار برنامه از سیستم مقابل این کار را بدون دخالت شما انجام می‌دهد).`,
      },
      { status: 409, headers },
    );
  }

  // ۲) مقایسهٔ همهٔ موارد
  const localPayloadBefore = await buildMirrorPayload(true);
  const localManifestBefore = manifestFromMirror(localPayloadBefore);
  const collectionsBefore = diffManifests(localManifestBefore, peerManifest);
  if (manifestsEqual(localManifestBefore, peerManifest)) {
    return Response.json({
      ok: true,
      verdict: "in_sync",
      repaired: false,
      localVersion: APP_VERSION,
      peerVersion: peerManifest.version,
      collectionsBefore,
      collections: collectionsBefore,
      checkedAt: new Date().toISOString(),
    }, { headers });
  }

  // ۳) دریافت کامل از سیستم مقابل و اعمال روی این سیستم (گیت فقط دور اعمال محلی)
  let peerFullResponse: PeerFetchResponse;
  try {
    peerFullResponse = await peerFetch(new URL("/api/sync/mirror?full=1", target), {
      method: "GET",
      timeoutMs: TRANSFER_TIMEOUT_MS,
      maxResponseBytes: MAX_TRANSFER_BYTES,
      headers: authHeaders,
      expectedFingerprint: fingerprint,
    });
  } catch (error) {
    const code = peerErrorCode(error);
    return Response.json({ ok: false, code, error: peerErrorMessage(code, "دریافت کامل داده‌ها از سیستم مقابل ناموفق بود") }, { status: 502, headers });
  }
  if (peerFullResponse.status === 401 || peerFullResponse.status === 403) return authDenied();
  if (!peerFullResponse.ok) {
    return Response.json({ ok: false, code: "peer_unreachable", error: "دریافت کامل داده‌ها از سیستم مقابل ناموفق بود؛ دوباره تلاش کنید." }, { status: 502, headers });
  }
  let peerMirror: MirrorPayload;
  try {
    const body = (await peerFullResponse.json()) as { ok?: boolean; mirror?: MirrorPayload };
    if (!body?.ok || !body.mirror) throw new Error("bad payload");
    peerMirror = body.mirror;
  } catch {
    return Response.json({ ok: false, code: "protocol", error: "دادهٔ دریافتی از سیستم مقابل خوانا نبود؛ هر دو سیستم باید دقیقاً یک نسخه باشند." }, { status: 502, headers });
  }
  if (peerMirror.version !== APP_VERSION) {
    return Response.json(
      { ok: false, code: "version_mismatch", peerVersion: peerMirror.version, localVersion: APP_VERSION, error: "نسخهٔ سیستم مقابل با این سیستم یکسان نیست؛ ابتدا هر دو را به نسخهٔ جاری برسانید." },
      { status: 409, headers },
    );
  }
  const received = await withSyncPullGate(() => applyMirrorPayload(peerMirror));

  // ۴) ارسال کامل این سیستم (پس از دریافت) به سیستم مقابل برای اعمال آنجا
  const localPayload = await buildMirrorPayload(true);
  const localManifestFinal = manifestFromMirror(localPayload);
  const sent = mirrorPayloadCounts(localPayload);
  let applyResponse: PeerFetchResponse;
  try {
    applyResponse = await peerFetch(new URL("/api/sync/reconcile/apply", target), {
      method: "POST",
      timeoutMs: TRANSFER_TIMEOUT_MS,
      maxResponseBytes: MAX_MANIFEST_BYTES,
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ mirror: localPayload }),
      expectedFingerprint: fingerprint,
    });
  } catch (error) {
    const code = peerErrorCode(error);
    return Response.json(
      { ok: false, code, received, error: `${peerErrorMessage(code, "ارسال داده‌ها به سیستم مقابل ناموفق بود")} داده‌های دریافتی از سیستم مقابل روی این سیستم اعمال شد؛ پس از رفع مشکل دوباره بررسی کنید تا ارسال هم کامل شود.` },
      { status: 502, headers },
    );
  }
  if (applyResponse.status === 401) return authDenied(received);
  if (applyResponse.status === 403) {
    return Response.json({ ok: false, code: "peer_admin_required", received, error: pairToken ? "توکن جفت‌سازی دو سیستم هم‌خوان نیست؛ از پنل اتصال یک‌بار جفت‌سازی خودکار را بزنید." : "اتصال امن باید با حساب مدیرِ سیستم مقابل باشد؛ با PIN مدیر دوباره اتصال امن را برقرار کنید." }, { status: 403, headers });
  }
  if (!applyResponse.ok) {
    let peerError = "";
    try {
      const errBody = (await applyResponse.json()) as { error?: string };
      peerError = errBody.error ?? "";
    } catch { /* ignore */ }
    return Response.json({ ok: false, code: "apply_failed", received, error: peerError || "سیستم مقابل اعمال داده‌های ارسالی را نپذیرفت؛ دوباره بررسی کنید." }, { status: 502, headers });
  }

  // ۵) راستی‌آزمایی نهایی با مانیفست تازهٔ سیستم مقابل
  const peerAfterResult = await fetchPeerManifest(target, authHeaders, fingerprint);
  if (!peerAfterResult.ok) {
    return Response.json({
      ok: true,
      verdict: "repaired_unverified",
      repaired: true,
      received,
      sent,
      localVersion: APP_VERSION,
      peerVersion: peerManifest.version,
      collectionsBefore,
      collections: collectionsBefore,
      verifyError: peerAfterResult.error,
      checkedAt: new Date().toISOString(),
    }, { headers });
  }
  const collectionsAfter = diffManifests(localManifestFinal, peerAfterResult.manifest);
  const verdict = collectionsAfter.every((d) => d.equal) ? "in_sync" : "residual_diffs";
  return Response.json({
    ok: true,
    verdict,
    repaired: true,
    received,
    sent,
    localVersion: APP_VERSION,
    peerVersion: peerAfterResult.manifest.version,
    collectionsBefore,
    collections: collectionsAfter,
    checkedAt: new Date().toISOString(),
  }, { headers });
}
