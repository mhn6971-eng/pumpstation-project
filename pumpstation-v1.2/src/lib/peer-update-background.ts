import { ensureSeed, getAllSettings, saveSettings } from "@/db/seed";
import { ensurePairTrust, getPairToken } from "./pair-token.ts";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "./peer-target.ts";
import { probeLanPeer } from "./peer-fetch.ts";
import { applyPeerUpdate } from "./peer-update.ts";

/**
 * بررسی پس‌زمینهٔ آپدیت peer در خود سرور (نه مرورگر):
 * وقتی نسخهٔ جدیدتری روی سیستم مقابل باشد، بسته خودکار دانلود/راستی‌آزمایی
 * و آپدیتر ویندوز اجرا می‌شود — بدون PIN، بدون باز بودن مرورگر و بدون اینکه
 * اپراتور دکمه‌ای بزند. اعتماد ماشینی از توکن جفت‌سازی (pair-token) می‌آید و
 * کانال همچنان HTTPS با اثر انگشت پین‌شده است.
 *
 * زمان‌بندی در instrumentation.node.ts ثبت می‌شود (هر ۶۰ ثانیه). تلاش ناموفق
 * دانلود طبق backoff داخلی ۳۰ دقیقه‌ای deferred می‌شود.
 */
export async function runBackgroundPeerUpdateCheck(): Promise<void> {
  await ensureSeed();
  const cfg = await getAllSettings();
  if (cfg.peerAutoUpdate === false) return;

  const role = selfRole();
  const target = parseConfiguredPeerAddress(peerAddressFor(role, cfg));
  if (!target) return;

  let fingerprint = cfg.peerTlsFingerprint ?? "";
  if (!fingerprint) {
    // اثر انگشت ثبت نشده (مثلاً IP دستی وارد شده): از همان کانال پروب جفت‌سازی،
    // گواهی سیستم مقابل خوانده و پین می‌شود تا مسیر خودکار هم کار کند.
    const probed = await probeLanPeer(target, 4_000).catch(() => null);
    if (!probed) return;
    fingerprint = probed.fingerprint;
    await saveSettings({ peerTlsFingerprint: fingerprint });
  }

  const pairToken = (await getPairToken()) || (await ensurePairTrust(target, fingerprint))?.token || "";
  const result = await applyPeerUpdate({ target, fingerprint, cookie: "", pairToken });
  if (result.outcome === "restarting" || result.outcome === "staged") {
    console.info(`[peer-update] نسخهٔ ${result.version} از سیستم مقابل دریافت شد (outcome=${result.outcome})`);
  }
}
