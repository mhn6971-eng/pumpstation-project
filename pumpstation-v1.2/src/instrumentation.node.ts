/**
 * منطق مخصوص Node: ثبت خطاهای کشنده و خاموشی تمیز دیتابیس.
 * جدا از instrumentation.ts نگه داشته شده تا در باندل Edge استفاده نشود.
 */
export async function registerNode() {
  const { recordEvent } = await import("@/lib/log");

  // In production, validate the roster and initialize safe defaults before serving requests.
  // A missing/sample roster is a startup failure, not a page-level 500 after the server is live.
  if (process.env.NODE_ENV === "production") {
    const { ensureSeed } = await import("@/db/seed");
    await ensureSeed();
    const runtime = globalThis as typeof globalThis & {
      __pumpstationQueueTimer?: NodeJS.Timeout;
      __pumpstationWinccOsTimer?: NodeJS.Timeout;
      __pumpstationPeerUpdateTimer?: NodeJS.Timeout;
    };
    if (!runtime.__pumpstationQueueTimer) {
      const runQueue = async () => {
        try {
          const { processPendingReports } = await import("@/lib/report-queue");
          await processPendingReports();
        } catch (error) {
          await recordEvent({ level: "warn", source: "send-queue", message: "پردازش خودکار صف گزارش ناموفق بود", detail: error });
        }
      };
      const timer = setInterval(() => void runQueue(), 30_000);
      timer.unref();
      runtime.__pumpstationQueueTimer = timer;
      const firstRun = setTimeout(() => void runQueue(), 5_000);
      firstRun.unref();
    }
    if (process.env.PUMPSTATION_NODE_ROLE !== "secondary" && !runtime.__pumpstationWinccOsTimer) {
      const runWinccPoll = async () => {
        try {
          const { executeWinccOsPollBatch } = await import("@/lib/wincc-os-service");
          await executeWinccOsPollBatch({ isAuto: true, userKey: "system", respectSchedule: true });
        } catch (error) {
          await recordEvent({ level: "warn", source: "wincc-os", message: "پایش خودکار پوشهٔ WinCC/OS ناموفق بود", detail: error });
        }
      };
      const osTimer = setInterval(() => void runWinccPoll(), 60_000);
      osTimer.unref();
      runtime.__pumpstationWinccOsTimer = osTimer;
      const firstOsRun = setTimeout(() => void runWinccPoll(), 15_000);
      firstOsRun.unref();
    }
    // بررسی پس‌زمینهٔ آپدیت برنامه از سیستم مقابل: بدون مرورگر و بدون PIN.
    // وقتی سیستم مقابل نسخهٔ جدیدتری داشته باشد سرور خودش دانلود و آپدیت می‌کند.
    if (!runtime.__pumpstationPeerUpdateTimer) {
      const runPeerUpdateCheck = async () => {
        try {
          const { runBackgroundPeerUpdateCheck } = await import("@/lib/peer-update-background");
          await runBackgroundPeerUpdateCheck();
        } catch (error) {
          await recordEvent({ level: "warn", source: "peer-update", message: "بررسی پس‌زمینهٔ آپدیت برنامه از سیستم مقابل ناموفق بود", detail: error });
        }
      };
      const rawInterval = Number(process.env.PUMPSTATION_PEER_UPDATE_CHECK_MS ?? 60_000);
      const intervalMs = Number.isInteger(rawInterval) && rawInterval >= 10_000 && rawInterval <= 600_000 ? rawInterval : 60_000;
      const updateTimer = setInterval(() => void runPeerUpdateCheck(), intervalMs);
      updateTimer.unref();
      runtime.__pumpstationPeerUpdateTimer = updateTimer;
      const firstUpdateRun = setTimeout(() => void runPeerUpdateCheck(), Math.min(20_000, intervalMs));
      firstUpdateRun.unref();
    }
  }

  process.on("unhandledRejection", (reason) => {
    void recordEvent({ level: "error", source: "process", message: "unhandledRejection", detail: reason });
  });
  process.on("uncaughtException", (error) => {
    void recordEvent({ level: "error", source: "process", message: "uncaughtException", detail: error });
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      const { client } = await import("@/db");
      await client.close();
    } catch {
      /* اگر بسته نشد، پروسه خارج می‌شود */
    } finally {
      process.exit(0);
    }
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}
