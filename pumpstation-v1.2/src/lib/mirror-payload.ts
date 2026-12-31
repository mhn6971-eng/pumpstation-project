import { asc, desc, gte } from "drizzle-orm";
import { db } from "@/db";
import {
  alerts,
  dailyTotals,
  equipment,
  equipmentReports,
  meggerTests,
  motorReadings,
  motors,
  motorServices,
  oilChanges,
  operatorNotes,
  pmRecords,
  pmTemplates,
  problems,
  processReadings,
  reports,
  settings,
  shifts,
  motorStateLogs,
} from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { addDaysToDay, operationalDay } from "@/lib/jalali";
import { APP_VERSION } from "@/lib/version";

/**
 * کلیدهای تنظیماتی که هرگز نباید بین دو سیستم همگام شوند (نشانی سیستم مقابل،
 * اثر انگشت گواهی، راز دستگاه و مانند آن فقط روی همان دستگاه می‌مانند).
 */
const SAFE_SETTING_KEYS = new Set([
  "serviceInterval",
  "meggerIntervalMonths",
  "vibWarn",
  "vibCrit",
  "windingWarn",
  "windingCrit",
  "bearingWarn",
  "bearingCrit",
  "currentWarn",
  "currentCrit",
  "shiftOverride",
  "processSetpoints",
  "pmSchedules",
]);

export function isSafeMirrorSettingKey(key: string): boolean {
  return SAFE_SETTING_KEYS.has(key) || key.startsWith("shiftMembers:") || key.startsWith("shiftPerson:");
}

export type MirrorPayload = {
  version: string;
  sinceDay: string;
  shifts: { key: string; label: string; role: string; members: string[] }[];
  settings: { key: string; value: unknown }[];
  equipment: (typeof equipment.$inferSelect)[];
  motors: (typeof motors.$inferSelect)[];
  motorStateLogs: (typeof motorStateLogs.$inferSelect)[];
  processReadings: (typeof processReadings.$inferSelect)[];
  dailyTotals: (typeof dailyTotals.$inferSelect)[];
  motorReadings: (typeof motorReadings.$inferSelect)[];
  operatorNotes: (typeof operatorNotes.$inferSelect)[];
  alerts: (typeof alerts.$inferSelect)[];
  motorServices: (typeof motorServices.$inferSelect)[];
  meggerTests: (typeof meggerTests.$inferSelect)[];
  oilChanges: (typeof oilChanges.$inferSelect)[];
  equipmentReports: (typeof equipmentReports.$inferSelect)[];
  pmTemplates: (typeof pmTemplates.$inferSelect)[];
  pmRecords: (typeof pmRecords.$inferSelect)[];
  problems: (typeof problems.$inferSelect)[];
  reports: (typeof reports.$inferSelect)[];
};

export { MIRROR_COLLECTIONS, mirrorPayloadCounts, type MirrorCollectionName } from "./mirror-collections.ts";

/**
 * ساخت payload آینه از دیتابیس محلی.
 * حالت عادی (full=false): پنجرهٔ اخیر برای pull دوره‌ای (۹۰ روز / سقف ردیف).
 * حالت full=true: همهٔ رکوردهای همهٔ تاریخچه — فقط برای «بررسی کامل و یکسان‌سازی»
 * دستی بین دو سیستم؛ چون pull دوره‌ای آن را هر ۱۵ ثانیه نمی‌فرستد.
 */
export async function buildMirrorPayload(full = false): Promise<MirrorPayload> {
  await ensureSeed();
  const op = operationalDay();
  const windowSinceDay = addDaysToDay(op.day, -90);
  const sinceDay = full ? "0000-01-01" : addDaysToDay(op.day, -90);
  const rowLimit = full ? 1_000_000_000 : 1000;
  const reportLimit = full ? 1_000_000_000 : 500;

  const [
    shiftRows,
    settingRows,
    equipmentRows,
    motorRows,
    processRows,
    dailyTotalRows,
    motorReadingRows,
    noteRows,
    alertRows,
    serviceRows,
    meggerRows,
    oilRows,
    eqReportRows,
    pmTemplateRows,
    pmRecordRows,
    problemRows,
    reportRows,
    motorStateLogRows,
  ] = await Promise.all([
    db.select({ key: shifts.key, label: shifts.label, role: shifts.role, members: shifts.members }).from(shifts),
    db.select().from(settings),
    db.select().from(equipment),
    db.select().from(motors),
    db.select().from(processReadings).where(gte(processReadings.day, sinceDay)),
    db.select().from(dailyTotals).where(gte(dailyTotals.day, sinceDay)),
    db.select().from(motorReadings).where(gte(motorReadings.day, sinceDay)),
    db.select().from(operatorNotes).where(gte(operatorNotes.day, sinceDay)),
    db.select().from(alerts).orderBy(desc(alerts.id)).limit(rowLimit),
    db.select().from(motorServices).orderBy(desc(motorServices.id)).limit(rowLimit),
    db.select().from(meggerTests).orderBy(desc(meggerTests.id)).limit(rowLimit),
    db.select().from(oilChanges).orderBy(desc(oilChanges.id)).limit(rowLimit),
    db.select().from(equipmentReports).orderBy(desc(equipmentReports.id)).limit(rowLimit),
    db.select().from(pmTemplates),
    db.select().from(pmRecords).orderBy(desc(pmRecords.id)).limit(rowLimit),
    db.select().from(problems).orderBy(desc(problems.id)).limit(rowLimit),
    db.select().from(reports).orderBy(desc(reports.id)).limit(reportLimit),
    db.select().from(motorStateLogs).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
  ]);

  return {
    version: APP_VERSION,
    sinceDay: windowSinceDay,
    shifts: shiftRows,
    settings: settingRows.filter((row) => isSafeMirrorSettingKey(row.key)),
    equipment: equipmentRows,
    motors: motorRows,
    motorStateLogs: motorStateLogRows,
    processReadings: processRows,
    dailyTotals: dailyTotalRows,
    motorReadings: motorReadingRows,
    operatorNotes: noteRows,
    alerts: alertRows,
    motorServices: serviceRows,
    meggerTests: meggerRows,
    oilChanges: oilRows,
    equipmentReports: eqReportRows,
    pmTemplates: pmTemplateRows,
    pmRecords: pmRecordRows,
    problems: problemRows,
    reports: reportRows,
  };
}
