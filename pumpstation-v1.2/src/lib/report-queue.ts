import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { channels, reports, sendQueue, settings } from "@/db/schema";
import { sendBotDocument } from "@/lib/bot";
import { findPdfBrowser, renderHtmlToPdf } from "@/lib/channel-pdf";
import { renderChannelReport } from "@/lib/channel-report";
import { jalaliNow } from "@/lib/jalali";

let activeRun: Promise<{ sent: number; attempted: number }> | null = null;
const retryDelaysMs = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000];
const retryDelay = (attempt: number) => retryDelaysMs[Math.min(Math.max(0, attempt - 1), retryDelaysMs.length - 1)];

function safeFilename(title: string, id: number, ext: ".pdf" = ".pdf") {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim().slice(0, 140);
  return `${clean || "گزارش"}-${id}${ext}`;
}

/** نام فایل PDF کانال: عنوان — تاریخ — شیفت — شماره گزارش (همیشه PDF). */
function reportFilename(report: { title: string; day: string; operators: string; shiftKey: string; id: number }): string {
  const shiftLabel = (report.operators.includes(" — ") ? report.operators.split(" — ")[0] : report.shiftKey || "").trim();
  const parts = [report.title, report.day, shiftLabel ? `شیفت ${shiftLabel}` : ""].filter(Boolean);
  return safeFilename(parts.join(" — "), report.id);
}

async function sendOne(id: number, force: boolean) {
  const item = (await db.select().from(sendQueue).where(and(eq(sendQueue.id, id), eq(sendQueue.status, "pending"))).limit(1))[0];
  if (!item || item.channelKey !== "daily") return { sent: 0, attempted: 0 };
  const dueAt = Date.parse(item.nextAttemptAt);
  if (!force && Number.isFinite(dueAt) && dueAt > Date.now()) return { sent: 0, attempted: 0 };

  const report = (await db.select().from(reports).where(eq(reports.id, item.reportId)).limit(1))[0];
  if (!report) {
    await db.update(sendQueue).set({ status: "canceled", lastError: "گزارش اصلی پیدا نشد", nextAttemptAt: "" }).where(eq(sendQueue.id, item.id));
    return { sent: 0, attempted: 0 };
  }
  const hidden = (await db.select().from(settings).where(eq(settings.key, `reportHidden:${report.id}`)).limit(1))[0]?.value === true;
  if (hidden) {
    await db.update(sendQueue).set({ status: "canceled", lastError: "گزارش از فهرست پنهان شده است", nextAttemptAt: "" }).where(eq(sendQueue.id, item.id));
    return { sent: 0, attempted: 0 };
  }
  const channel = (await db.select().from(channels).where(eq(channels.key, "daily")).limit(1))[0];
  if (!channel?.enabled || !channel.token || !channel.chatId) {
    await db.update(sendQueue).set({ lastError: "کانال بله/ایتا تنظیم یا فعال نشده است", nextAttemptAt: new Date(Date.now() + retryDelaysMs.at(-1)!).toISOString() }).where(eq(sendQueue.id, item.id));
    return { sent: 0, attempted: 0 };
  }

  const attempts = item.attempts + 1;
  await db.update(sendQueue).set({ attempts, nextAttemptAt: new Date(Date.now() + retryDelay(attempts)).toISOString(), lastError: "در حال تلاش برای ارسال" }).where(eq(sendQueue.id, item.id));
  try {
    const html = renderChannelReport({ id: report.id, kind: report.kind, title: report.title, day: report.day, operators: report.operators, createdAt: report.createdAt, payload: report.payload });
    const provider = channel.provider === "bale" ? "bale" : "eitaa";
    const dateCaption = report.kind === "monthly_operations" ? `ماه: ${String(report.payload.month ?? report.day.slice(0, 7))}` : `روز: ${report.day}`;
    // همهٔ گزارش‌های کانال به‌صورت PDF ارسال می‌شوند (بدون fallback به HTML)؛
    // اگر مرورگر پیدا نشود خطای واضح ثبت و ارسال با تلاش مجدد ادامه پیدا می‌کند.
    const browserPath = await findPdfBrowser();
    const docBytes = await renderHtmlToPdf(html, browserPath ? { browserPath } : undefined);
    await sendBotDocument({
      provider,
      token: channel.token,
      chatId: channel.chatId,
      filename: reportFilename({ title: report.title, day: report.day, operators: report.operators, shiftKey: report.shiftKey, id: report.id }),
      data: docBytes,
      mimeType: "application/pdf",
      caption: `${report.title}\n${dateCaption}${report.operators ? `\n${report.operators}` : ""}`,
    });
    await db.update(sendQueue).set({ status: "sent", sentAt: jalaliNow(), lastError: "", nextAttemptAt: "" }).where(eq(sendQueue.id, item.id));
    return { sent: 1, attempted: 1 };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "خطای شبکه";
    await db.update(sendQueue).set({ lastError: detail.slice(0, 1000), nextAttemptAt: new Date(Date.now() + retryDelay(attempts)).toISOString() }).where(eq(sendQueue.id, item.id));
    return { sent: 0, attempted: 1 };
  }
}

/** Single-flight sender shared by the online worker and manual retry control. */
export function processPendingReports(options: { force?: boolean; ids?: number[] } = {}) {
  if (activeRun) return activeRun;
  activeRun = (async () => {
    let sent = 0;
    let attempted = 0;
    const force = options.force === true;
    const pending = options.ids?.length
      ? await db.select({ id: sendQueue.id }).from(sendQueue).where(and(eq(sendQueue.status, "pending"), eq(sendQueue.channelKey, "daily"))).orderBy(asc(sendQueue.id))
      : await db.select({ id: sendQueue.id }).from(sendQueue).where(and(eq(sendQueue.status, "pending"), eq(sendQueue.channelKey, "daily"))).orderBy(asc(sendQueue.id)).limit(50);
    const ids = options.ids?.length ? pending.filter((x) => options.ids!.includes(x.id)).map((x) => x.id) : pending.map((x) => x.id);
    for (const id of ids) {
      const result = await sendOne(id, force);
      sent += result.sent;
      attempted += result.attempted;
    }
    return { sent, attempted };
  })().finally(() => { activeRun = null; });
  return activeRun;
}
