import type { MirrorPayload } from "./mirror-payload.ts";

/** نام مجموعه‌های داده‌ای payload آینه — ترتیب نمایش در پنل بررسی کامل هم همین است. این ماژول عمداً بدون وابستگی اجرایی است تا تست‌ها مستقیم آن را بخوانند. */
export const MIRROR_COLLECTIONS = [
  "shifts",
  "settings",
  "equipment",
  "motors",
  "motorStateLogs",
  "processReadings",
  "dailyTotals",
  "motorReadings",
  "operatorNotes",
  "alerts",
  "motorServices",
  "meggerTests",
  "oilChanges",
  "equipmentReports",
  "pmTemplates",
  "pmRecords",
  "problems",
  "reports",
] as const;

export type MirrorCollectionName = (typeof MIRROR_COLLECTIONS)[number];

/** تعداد رکورد هر مجموعه در یک payload (برای گزارش «چند ثبت رسید/فرستاده شد»). */
export function mirrorPayloadCounts(mirror: MirrorPayload): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const name of MIRROR_COLLECTIONS) {
    const rows = mirror[name] as unknown[] | undefined;
    counts[name] = Array.isArray(rows) ? rows.length : 0;
  }
  return counts;
}
