import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  alerts,
  dailyTotals,
  motorReadings,
  motorReadingsArchive,
  processReadings,
  processReadingsArchive,
  settings,
  valueAudits,
} from "@/db/schema";
import { PROCESS_PARAMS } from "@/lib/domain";
import { jalaliNow, operationalDay, pad, storedIntervalForCurrent } from "@/lib/jalali";
import { getProcessThresholds, logActivity, thresholdSeverity } from "@/lib/state";
import { withSyncActionGate } from "@/lib/sync-pull-gate";
import { parseRecordedClock, type WinccHourlyDayMap } from "@/lib/wincc-hourly";
import type { WinccPreview, WinccSamplingMode } from "@/lib/wincc-import";

export const WINCC_MAPPINGS_KEY = "winccTagMappings";

export async function readSavedWinccMappings(): Promise<Record<string, string>> {
  const row = (await db.select().from(settings).where(eq(settings.key, WINCC_MAPPINGS_KEY)).limit(1))[0];
  if (!row || typeof row.value !== "object" || row.value === null || Array.isArray(row.value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(row.value as Record<string, unknown>)) {
    if (typeof v === "string" && k.trim()) out[k] = v;
  }
  return out;
}

/**
 * Operator coexistence rule:
 * - If existing row was recorded by WinCC -> always update.
 * - If existing row was recorded by an operator at exact anchor hour:00 -> WinCC takes priority.
 * - If existing row was recorded by an operator at another minute (e.g. 13:02) -> keep operator value untouched.
 */
function shouldOverwriteExistingSlot(
  existing: { shiftKey: string; recordedAt: string },
  day: string,
  intervalIndex: number,
): boolean {
  if (existing.shiftKey === "wincc") return true;
  const anchorHour = [12, 18, 0, 6][intervalIndex] ?? 12;
  const clk = parseRecordedClock(existing.recordedAt, day, intervalIndex);
  return clk.hour === anchorHour && clk.minute === 0;
}

export async function commitWinccPreview(params: {
  preview: WinccPreview;
  samplingMode: WinccSamplingMode;
  savedMappings: Record<string, string>;
  overrideMappings: Record<string, string>;
  saveMappings: boolean;
  userKey: string;
  fileName: string;
  sourceLabel?: string;
}) {
  const { preview, samplingMode, savedMappings, overrideMappings, saveMappings, userKey, fileName, sourceLabel } = params;

  return await withSyncActionGate(async () => {
    const op = operationalDay();
    const scheduleMarker = (await db.select().from(settings).where(eq(settings.key, "processIntervalsV2StartDay")).limit(1))[0];
    const scheduleStartDay = typeof scheduleMarker?.value === "string" ? scheduleMarker.value : op.day;
    const thresholds = await getProcessThresholds();

    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    let keptOperator = 0;
    let skippedFuture = 0;
    let skippedArchived = 0;
    let hourlySaved = 0;
    const nowStamp = jalaliNow();

    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('pumpstation-readings-archive'))`);

      for (const rec of preview.records) {
        if (rec.day > op.day) {
          skippedFuture += 1;
          continue;
        }
        if (rec.scope === "total") {
          const existing = (await tx.select().from(dailyTotals).where(eq(dailyTotals.day, rec.day)).limit(1))[0];
          if (existing) {
            if (existing.value === rec.value) {
              unchanged += 1;
            } else {
              await tx.insert(valueAudits).values({
                at: nowStamp,
                shiftKey: userKey,
                scope: "total",
                tag: "TOTAL-FIT",
                param: "TOTAL-FIT",
                oldValue: String(existing.value),
                newValue: String(rec.value),
              });
              await tx.update(dailyTotals).set({ value: rec.value, updatedAt: nowStamp, shiftKey: "wincc" }).where(eq(dailyTotals.id, existing.id));
              updated += 1;
            }
          } else {
            await tx.insert(dailyTotals).values({
              day: rec.day,
              value: rec.value,
              shiftKey: "wincc",
              recordedAt: `${rec.day} 24:00:00`,
              updatedAt: nowStamp,
            });
            inserted += 1;
          }
          continue;
        }

        if (samplingMode === "hourly" && !rec.isShiftAnchor) continue;

        const legacy = rec.day < scheduleStartDay;
        const dbInterval = storedIntervalForCurrent(rec.intervalIndex, legacy);
        if (dbInterval === null) continue;
        const anchorHour = [12, 18, 0, 6][rec.intervalIndex] ?? 12;
        const winccStamp = `${rec.day} ${pad(anchorHour)}:00:00`;

        if (rec.scope === "process") {
          const archived = (await tx.select({ id: processReadingsArchive.id }).from(processReadingsArchive).where(and(
            eq(processReadingsArchive.day, rec.day),
            eq(processReadingsArchive.intervalIndex, dbInterval),
            eq(processReadingsArchive.tag, rec.tag),
          )).limit(1))[0];
          if (archived) { skippedArchived += 1; continue; }

          const existing = (await tx.select().from(processReadings).where(and(
            eq(processReadings.day, rec.day),
            eq(processReadings.intervalIndex, dbInterval),
            eq(processReadings.tag, rec.tag),
          )).limit(1))[0];
          if (existing) {
            if (!shouldOverwriteExistingSlot(existing, rec.day, rec.intervalIndex)) {
              keptOperator += 1;
            } else if (existing.value === rec.value) {
              unchanged += 1;
            } else {
              await tx.insert(valueAudits).values({
                at: nowStamp,
                shiftKey: userKey,
                scope: "process",
                tag: rec.tag,
                param: rec.tag,
                oldValue: String(existing.value),
                newValue: String(rec.value),
              });
              await tx.update(processReadings).set({ value: rec.value, updatedAt: nowStamp, shiftKey: "wincc" }).where(eq(processReadings.id, existing.id));
              updated += 1;
            }
          } else {
            await tx.insert(processReadings).values({
              day: rec.day,
              intervalIndex: dbInterval,
              tag: rec.tag,
              value: rec.value,
              shiftKey: "wincc",
              recordedAt: winccStamp,
              updatedAt: nowStamp,
            }).onConflictDoNothing();
            inserted += 1;
          }

          const meta = PROCESS_PARAMS.find((p) => p.tag === rec.tag);
          const severity = thresholdSeverity(rec.value, thresholds[rec.tag]);
          if (meta && severity !== "ok") {
            await tx.insert(alerts).values({
              tag: rec.tag,
              param: rec.tag,
              label: meta.label,
              value: rec.value,
              severity,
              message: `${rec.tag} / ${meta.label} = ${rec.value} ${meta.unit} (ورود از WinCC)`,
              day: rec.day,
              shiftKey: userKey,
              at: nowStamp,
              seenAt: "",
              actedAt: "",
              seenShift: "",
              actedShift: "",
              resolvedAt: "",
            }).onConflictDoUpdate({
              target: [alerts.tag, alerts.param, alerts.day],
              targetWhere: sql`${alerts.actedAt} = '' AND ${alerts.resolvedAt} = ''`,
              set: {
                value: sql`excluded.value`,
                severity: sql`excluded.severity`,
                message: sql`excluded.message`,
                at: sql`excluded.at`,
                shiftKey: sql`excluded.shift_key`,
              },
            });
          }
        } else if (rec.scope === "motor") {
          const archived = (await tx.select({ id: motorReadingsArchive.id }).from(motorReadingsArchive).where(and(
            eq(motorReadingsArchive.tag, rec.tag),
            eq(motorReadingsArchive.day, rec.day),
            eq(motorReadingsArchive.intervalIndex, dbInterval),
            eq(motorReadingsArchive.param, rec.param),
          )).limit(1))[0];
          if (archived) { skippedArchived += 1; continue; }

          const existing = (await tx.select().from(motorReadings).where(and(
            eq(motorReadings.tag, rec.tag),
            eq(motorReadings.day, rec.day),
            eq(motorReadings.intervalIndex, dbInterval),
            eq(motorReadings.param, rec.param),
          )).limit(1))[0];
          if (existing) {
            if (!shouldOverwriteExistingSlot(existing, rec.day, rec.intervalIndex)) {
              keptOperator += 1;
            } else if (existing.value === rec.value) {
              unchanged += 1;
            } else {
              await tx.insert(valueAudits).values({
                at: nowStamp,
                shiftKey: userKey,
                scope: "motor",
                tag: rec.tag,
                param: rec.param,
                oldValue: String(existing.value),
                newValue: String(rec.value),
              });
              await tx.update(motorReadings).set({ value: rec.value, updatedAt: nowStamp, shiftKey: "wincc" }).where(eq(motorReadings.id, existing.id));
              updated += 1;
            }
          } else {
            await tx.insert(motorReadings).values({
              tag: rec.tag,
              day: rec.day,
              intervalIndex: dbInterval,
              param: rec.param,
              value: rec.value,
              shiftKey: "wincc",
              recordedAt: winccStamp,
              updatedAt: nowStamp,
            }).onConflictDoNothing();
            inserted += 1;
          }
        }
      }

      if (samplingMode === "hourly") {
        const byDay = new Map<string, WinccHourlyDayMap>();
        for (const h of preview.hourlyRows) {
          if (!h.targetId || h.targetId === "ignore") continue;
          if (h.jalaliDay > op.day) continue;
          let dayMap = byDay.get(h.jalaliDay);
          if (!dayMap) { dayMap = {}; byDay.set(h.jalaliDay, dayMap); }
          if (!dayMap[h.targetId]) dayMap[h.targetId] = {};
          dayMap[h.targetId][String(h.hour1to24)] = { v: h.value, t: h.rawTime };
          hourlySaved += 1;
        }
        for (const [jDay, tagMap] of byDay.entries()) {
          const key = `winccHourly:${jDay}`;
          const curRow = (await tx.select().from(settings).where(eq(settings.key, key)).limit(1))[0];
          const merged: WinccHourlyDayMap =
            curRow && typeof curRow.value === "object" && curRow.value !== null && !Array.isArray(curRow.value)
              ? { ...(curRow.value as WinccHourlyDayMap) }
              : {};
          for (const [tId, hoursObj] of Object.entries(tagMap)) {
            merged[tId] = { ...(merged[tId] ?? {}), ...hoursObj };
          }
          await tx.insert(settings).values({ key, value: merged }).onConflictDoUpdate({
            target: settings.key,
            set: { value: merged },
          });
        }
      }

      if (saveMappings) {
        const mergedMappings: Record<string, string> = { ...savedMappings };
        for (const d of preview.discoveredTags) {
          if (d.targetId && d.targetId !== "ignore") mergedMappings[d.rawTag] = d.targetId;
        }
        for (const [k, v] of Object.entries(overrideMappings)) {
          if (typeof v === "string" && k.trim()) mergedMappings[k] = v;
        }
        await tx.insert(settings).values({ key: WINCC_MAPPINGS_KEY, value: mergedMappings }).onConflictDoUpdate({
          target: settings.key,
          set: { value: mergedMappings },
        });
      }

      const prefix = sourceLabel ? `${sourceLabel}: ` : "";
      await logActivity(
        userKey,
        "ورود داده از WinCC",
        `${prefix}${fileName} — ساعتی: ${hourlySaved}، نوبت (جدید: ${inserted}، جایگزینی هم‌ساعت: ${updated}، حفظ ثبت اپراتور: ${keptOperator})`,
        tx as unknown as typeof db,
      );
    });

    return {
      ok: true as const,
      result: {
        inserted,
        updated,
        unchanged,
        keptOperator,
        hourlySaved,
        skippedFuture,
        skippedArchived,
        totalProcessed: preview.records.length,
      },
      message: `ثبت شد: ${hourlySaved} دادهٔ ساعتی برای نمودار/گزارش (نوبت‌های داشبورد: ${inserted} جدید، ${updated} جایگزینی هم‌ساعت، ${keptOperator} ثبت غیرهم‌ساعت اپراتور حفظ شد)`,
    };
  });
}
