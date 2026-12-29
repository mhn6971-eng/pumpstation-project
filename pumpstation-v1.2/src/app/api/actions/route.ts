import { randomUUID } from "node:crypto";
import {asc,  and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { AppError, badRequest, errorResponse, forbidden } from "@/lib/errors";
import {
  shifts,
  settings,
  equipment,
  motors,
  processReadings,
  processReadingsArchive,
  dailyTotals,
  motorReadings,
  motorReadingsArchive,
  motorStateLogs,
  motorServices,
  meggerTests,
  oilChanges,
  equipmentReports,
  pmTemplates,
  pmRecords,
  alerts,
  activity,
  problems,
  reports,
  operatorNotes,
  valueAudits,
  sendQueue,
  channels,
  sessions as sessionsTable,
  appEvents,
  idempotencyKeys,
} from "@/db/schema";
import { getSessionId, getSessionUser, revokeSessions } from "@/lib/auth";
import { cleanupSessions, listSessions, revokeAllSessions, revokeSession } from "@/lib/sessions";
import { verifyActivityChain } from "@/lib/audit";
import { archiveOlderThan, archiveStats, pruneArchives } from "@/lib/archive";
import { recordEvent } from "@/lib/log";
import { hashPin, verifyPin } from "@/lib/pin";
import { generateBackupCode, generateTotpSecret, normalizeBackupCode, otpauthUrl, verifyTotp } from "@/lib/totp";
import { ensureSeed, getAllSettings, saveSettings } from "@/db/seed";
import { ensureMirrorFresh, mirrorLatest, mirrorStatus } from "@/lib/mirror";
import { createInternalBackup, deleteFileBackup, ensureDailyFileBackup, listFileBackups, verifyFileBackup, writeFileBackup } from "@/lib/backup";
import { storagePaths } from "@/lib/storage-layout";
import { listBackupBundles, restoreBackupBundle, verifyBackupBundle, writeBackupBundle } from "@/lib/backup-bundle";
import { bodyTooLarge, clearLoginLock, logSecurityEvent, rateLimitedResponse, tooLargeResponse, writeRateLimited } from "@/lib/security";
import { effectiveShift, getProcessThresholds, logActivity, thresholdSeverity, withTemporaryMembers } from "@/lib/state";
import { withIdempotencyLock } from "@/lib/idempotency-lock";
import { withSyncActionGate } from "@/lib/sync-pull-gate";
import { parseConfiguredPeerAddress } from "@/lib/peer-target";
import { buildMonthlyTotalsPayload, buildMotorHoursPayload, buildOperationalPayload, buildRegistryPayload, buildShiftHandoverPayload, buildTrendPayload, createReport, latestMotorRecords, normalizeRange, REPORT_KINDS } from "@/lib/reporting";
import { addDaysToDay, addIntervalToDay, INTERVALS, isValidJalaliDay, jalaliNow, operationalDay, parseStoredInstant, storedIntervalForCurrent } from "@/lib/jalali";
import { motorLifetimeHours, motorOnTimeMs, resolveMotorAnchor, type MotorHourLog } from "@/lib/motor-hours";
import { computePi, toMohm } from "@/lib/megger-assessment";
import { sendBotText } from "@/lib/bot";
import { processPendingReports } from "@/lib/report-queue";
import { persistReportFolderById } from "@/lib/report-files";
import { parseManualReport, serializeManualReport, validInspection } from "@/lib/manual-report";
import { makeRepairRequest } from "@/lib/repair-request";
import { plannedShift } from "@/lib/shift-calendar";
import { CATEGORIES, MOTORS, MOTOR_PARAMS, MOTOR_TYPE_LIMITS, MOTOR_STATE_FA, PROCESS_LIMITS, PROCESS_PARAMS, TOTAL_LIMITS, limitError, type Settings } from "@/lib/domain";

export const dynamic = "force-dynamic";

type Payload = Record<string, unknown>;
let bundleRestoreBusy = false;

function num(value: unknown, unbounded = false): number {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
    throw badRequest("مقدار عددی لازم است");
  }
  const n = typeof value === "string" ? Number(value.replace(/,/g, "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))) : Number(value);
  if (!Number.isFinite(n)) throw badRequest("مقدار عددی معتبر وارد کنید");
  if (!unbounded && Math.abs(n) > 10_000_000) throw badRequest("مقدار خارج از محدودهٔ منطقی است");
  return n;
}
function optNum(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  return num(value);
}
function str(value: unknown, max = 2000) {
  return String(value ?? "").trim().slice(0, max);
}
/** اعتبارسنجی محدودهٔ فیزیکی مقدار (H4) */
function inRange(value: number, limits: [number, number], label: string, unit: string) {
  if (value < limits[0] || value > limits[1]) throw badRequest(limitError(label, unit, limits[0], limits[1]).message);
  return value;
}

type Db = typeof db;

async function loadMotorLogs(d: Db, tag: string): Promise<MotorHourLog[]> {
  const rows = await d.select().from(motorStateLogs).where(eq(motorStateLogs.tag, tag)).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id));
  return rows.flatMap((row) => {
    const instant = parseStoredInstant(row.at);
    return instant === null ? [] : [{ tag: row.tag, fromState: row.fromState, toState: row.toState, at: row.at, instant, hoursDelta: row.hoursDelta ?? null }];
  });
}

function lifetimeOf(row: typeof motors.$inferSelect, logs: MotorHourLog[], nowMs: number): number {
  return motorLifetimeHours({ ...resolveMotorAnchor(row), logs, nowMs });
}
/** اجرای اتمیک چند نوشتن پشت‌سرهم (C5) — اگر یکی شکست بخورد هیچ‌کدام اعمال نمی‌شود */
async function runTx<T>(fn: (d: Db) => Promise<T>): Promise<T> {
  return (await db.transaction(async (tx) => fn(tx as unknown as Db))) as T;
}

/**
 * ثبت هشدار با ضدسیل (H3): برای هر (تگ، پارامتر، روز) فقط یک هشدار «باز» نگه داشته می‌شود
 * و ثبت‌های بعدی همان هشدار را به‌روز می‌کنند، نه ردیف تازه.
 */
async function addAlert(input: { tag: string; param: string; label: string; value: number; severity: "warning" | "critical"; message: string; day: string; shiftKey: string }, d: Db = db) {
  await d
    .insert(alerts)
    .values({ ...input, at: jalaliNow(), seenAt: "", actedAt: "", seenShift: "", actedShift: "", resolvedAt: "" })
    .onConflictDoUpdate({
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

/** وقتی مقدار به محدودهٔ مجاز برگشت، هشدارهای باز همان پارامتر بسته می‌شوند */
async function resolveAlerts(tag: string, param: string, day: string, d: Db = db) {
  const open = await d.select().from(alerts).where(and(eq(alerts.tag, tag), eq(alerts.param, param), eq(alerts.day, day), eq(alerts.actedAt, ""), eq(alerts.resolvedAt, "")));
  for (const row of open) {
    await d.update(alerts).set({ resolvedAt: jalaliNow() }).where(eq(alerts.id, row.id));
  }
}

async function audit(shiftKey: string, scope: string, tag: string, param: string, oldValue: unknown, newValue: unknown, d: Db = db) {
  await d.insert(valueAudits).values({ at: jalaliNow(), shiftKey, scope, tag, param, oldValue: String(oldValue), newValue: String(newValue) });
}

async function isReportHidden(reportId: number) {
  const row = (await db.select().from(settings).where(eq(settings.key, `reportHidden:${reportId}`)).limit(1))[0];
  return row?.value === true;
}

async function persistReportFileSafely(reportId: number) {
  try { await persistReportFolderById(reportId); }
  catch (error) { await recordEvent({ level: "warn", source: "reports", message: `گزارش ${reportId} در پوشهٔ گزارش‌ها نوشته نشد`, detail: error }); }
}

async function trySend(reportId: number, _channelKey: string, shiftKey: string) {
  const report = (await db.select().from(reports).where(eq(reports.id, reportId)).limit(1))[0];
  if (!report) throw badRequest("گزارش قابل ارسال پیدا نشد");
  const q = await db.insert(sendQueue).values({ reportId, channelKey: "daily", status: "pending", attempts: 0, lastError: "", nextAttemptAt: "", createdAt: jalaliNow(), sentAt: "", shiftKey }).returning({ id: sendQueue.id });
  await processPendingReports({ force: true, ids: [q[0].id] });
  const saved = (await db.select().from(sendQueue).where(eq(sendQueue.id, q[0].id)).limit(1))[0];
  const sent = saved?.status === "sent";
  return { queued: true, sent, message: sent ? "گزارش ذخیره و ارسال شد" : "گزارش ذخیره شد و برای ارسال خودکار در صف ماند" };
}

async function handlePost(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سامانه شوید" }, { status: 401 });
  await ensureSeed();

  // محدودیت نرخ نوشتن (H2)
  if (writeRateLimited(user.key)) {
    await logSecurityEvent("rate_limited", user.key, "local", "نوشتن بیش از حد مجاز");
    return rateLimitedResponse();
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return Response.json({ ok: false, error: "درخواست نامعتبر" }, { status: 400 });
  }
  if (bodyTooLarge(request, raw.length)) return tooLargeResponse();

  let body: { action?: string; payload?: Payload };
  try {
    body = JSON.parse(raw) as { action?: string; payload?: Payload };
  } catch {
    return Response.json({ ok: false, error: "درخواست نامعتبر" }, { status: 400 });
  }
  const action = String(body.action ?? "");
  const p: Payload = body.payload ?? {};
  const isAdmin = user.role === "admin";
  const op = operationalDay();
  const shift = await withTemporaryMembers(isAdmin ? await effectiveShift() : { key: user.key, label: user.label, members: user.members }, op.day);
  const shiftKey = user.key;
  const resolveRecordShift = async (targetDay: string) => {
    const requested = typeof p.shiftKey === "string" ? p.shiftKey.trim() : "";
    if (!requested) return { shift, shiftKey };
    if (requested === shift.key) return { shift, shiftKey: shift.key };
    const found = (await db.select().from(shifts).where(eq(shifts.key, requested)).limit(1))[0];
    if (!found) throw badRequest("شیفت انتخابی معتبر نیست");
    const resolved = await withTemporaryMembers({ key: found.key, label: found.label, members: found.members }, targetDay);
    return { shift: resolved, shiftKey: found.key };
  };
  void ensureDailyFileBackup().catch(() => {});
  void ensureMirrorFresh().catch(() => {});
  // تاریخ نامعتبر رد می‌شود، نه این‌که بی‌صدا امروز فرض شود (H4)
  let day = op.day;
  if (typeof p.day === "string" && p.day.trim()) {
    const candidate = p.day.trim();
    if (!isValidJalaliDay(candidate)) return Response.json({ ok: false, error: "تاریخ شمسی نامعتبر است (مثال درست: ۱۴۰۵/۰۸/۱۳)" }, { status: 400 });
    if (candidate > op.day) return Response.json({ ok: false, error: "ثبت داده برای تاریخ آینده مجاز نیست" }, { status: 400 });
    day = candidate;
  }
  // The UI always uses the current four-slot model. For historical dates, map
  // those slots onto their original DB indices without rewriting any old rows.
  const scheduleMarker = (await db.select().from(settings).where(eq(settings.key, "processIntervalsV2StartDay")).limit(1))[0];
  const scheduleStartDay = typeof scheduleMarker?.value === "string" ? scheduleMarker.value : op.day;
  const legacySchedule = day < scheduleStartDay;
  let uiInterval = op.intervalIndex;
  if (p.intervalIndex !== undefined && p.intervalIndex !== null && p.intervalIndex !== "") {
    const candidate = Number(p.intervalIndex);
    if (!Number.isInteger(candidate) || candidate < 0 || candidate >= INTERVALS.length) {
      return Response.json({ ok: false, error: "ساعت ثبت نامعتبر است" }, { status: 400 });
    }
    uiInterval = candidate;
  }
  const interval = storedIntervalForCurrent(uiInterval, legacySchedule);
  if (interval === null) return Response.json({ ok: false, error: "ساعت ثبت نامعتبر است" }, { status: 400 });
  const intervalLabel = INTERVALS[uiInterval]?.label ?? String(uiInterval + 1);
  const requireAdmin = () => {
    if (!isAdmin) throw forbidden("دسترسی ادمین لازم است");
  };

  // ضدثبتِ تکراری: اگر همین درخواست قبلاً با موفقیت انجام شده، همان پاسخ برگردانده می‌شود
  const idemRaw = (request.headers.get("idempotency-key") ?? "").trim().slice(0, 80);
  const idemKey = idemRaw ? `${shiftKey}:${idemRaw}` : "";
  if (idemKey) {
    const prior = (await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, idemKey)).limit(1))[0];
    if (prior?.response) {
      return Response.json(prior.response, { headers: { "idempotent-replay": "1", "cache-control": "no-store" } });
    }
  }

  try {
    const response = await (async (): Promise<Response> => {
      switch (action) {
      case "shift.person": {
        const targetDay = typeof p.opDay === "string" ? p.opDay.trim() : "";
        const targetShiftKey = typeof p.shiftKey === "string" ? p.shiftKey.trim() : "";
        if (!isValidJalaliDay(targetDay) || targetDay < op.day || targetDay > addDaysToDay(op.day, 366)) throw badRequest("تاریخ برنامه‌ریزی باید از امروز تا حداکثر یک سال آینده باشد");
        if (targetShiftKey !== plannedShift(targetDay)) throw badRequest("شیفت انتخابی با چرخهٔ برنامه‌ریزی آن روز هم‌خوان نیست");
        if (!isAdmin && (targetDay !== op.day || user.key !== targetShiftKey)) throw forbidden("برای برنامه‌ریزی تاریخ‌های آینده یا شیفت دیگر، دسترسی مدیر لازم است");
        const slot = Number(p.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot > 1) throw badRequest("نفر شیفت معتبر نیست");
        const roster = (await db.select().from(shifts).where(eq(shifts.key, targetShiftKey)).limit(1))[0];
        const original = roster?.members?.[slot];
        if (!original || p.member !== original) throw badRequest("اسامی اصلی تغییر کرده‌اند؛ تقویم را تازه کنید");
        if (p.status !== "normal" && p.status !== "leave" && p.status !== "swap") throw badRequest("وضعیت نامعتبر است");
        const replacement = typeof p.replacement === "string" ? p.replacement.trim() : "";
        if (p.status === "swap" && (!replacement || replacement.length > 80 || replacement === original)) throw badRequest("نام معتبر نفر جایگزین را وارد کنید");
        const key = `shiftPerson:${targetDay}:${targetShiftKey}:${slot}`;
        await runTx(async (d) => {
          await d.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
          const previous = (await d.select().from(settings).where(eq(settings.key, key)).limit(1))[0]?.value ?? null;
          if (JSON.stringify(previous) !== JSON.stringify(p.expected ?? null)) throw badRequest("وضعیت این نفر تغییر کرده؛ تقویم را تازه و دوباره بررسی کنید");
          const value = { day: targetDay, shiftKey: targetShiftKey, slot, member: original, status: p.status, replacement: p.status === "swap" ? replacement : "", at: jalaliNow(), by: shiftKey };
          await d.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
          const label = roster?.label ?? `شیفت ${targetShiftKey}`;
          await logActivity(shiftKey, "تغییر وضعیت نفر شیفت", `${targetDay} — ${label} — ${original}: ${p.status === "swap" ? `جایگزین ${replacement}` : p.status === "leave" ? "مرخصی" : "عادی"}`, d);
        });
        return Response.json({ ok: true, message: "وضعیت همین نفر برای تاریخ برنامه‌ریزی‌شده ثبت شد؛ روستر دائمی و PIN تغییر نکرد." });
      }
      case "shift.leave": {
        if (p.opDay !== op.day || p.shiftKey !== shift.key) throw badRequest("روز یا شیفت عوض شده است؛ صفحه را تازه کنید");
        const slot = Number(p.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= Math.min(shift.members.length, 2)) throw badRequest("نفر شیفت معتبر نیست");
        const member = shift.members[slot];
        if (!member || p.member !== member) throw badRequest("اسامی تغییر کرده‌اند؛ صفحه را تازه کنید");
        if (typeof p.leave !== "boolean") throw badRequest("وضعیت مرخصی نامعتبر است");
        const key = `shiftLeave:${op.day}:${shift.key}:${slot}:${encodeURIComponent(member)}`;
        await runTx(async (d) => {
          await d.insert(settings).values({ key, value: { day: op.day, shiftKey: shift.key, slot, member, leave: p.leave, at: jalaliNow(), by: shiftKey } }).onConflictDoUpdate({ target: settings.key, set: { value: { day: op.day, shiftKey: shift.key, slot, member, leave: p.leave, at: jalaliNow(), by: shiftKey } } });
          await logActivity(shiftKey, p.leave ? "ثبت مرخصی شیفت" : "لغو مرخصی شیفت", `${op.day} — ${shift.label} — ${member}`, d);
        });
        return Response.json({ ok: true, message: p.leave ? "مرخصی ثبت شد" : "مرخصی لغو شد" });
      }
      case "shift.temporaryMembers": {
        if (p.opDay !== op.day || p.shiftKey !== shift.key) throw badRequest("روز یا شیفت عوض شده است؛ صفحه را تازه کرده و دوباره بررسی کنید");
        if (!Array.isArray(p.members)) throw badRequest("نام نفرات شیفت را وارد کنید");
        const members = p.members.map((member) => typeof member === "string" ? member.trim() : "");
        if (!members.length || members.length > 4 || members.some((name) => !name || name.length > 80)) throw badRequest("یک تا چهار نام معتبر (حداکثر ۸۰ نویسه) وارد کنید");
        const key = `shiftMembers:${op.day}:${shift.key}`;
        await runTx(async (d) => {
          await d.insert(settings).values({ key, value: members }).onConflictDoUpdate({ target: settings.key, set: { value: members } });
          await logActivity(shiftKey, "جابجایی موقت نفرات شیفت", `${op.day} — ${shift.label}: ${shift.members.join("، ")} ← ${members.join("، ")}`, d);
        });
        return Response.json({ ok: true, message: "نفرات این شیفت تا ساعت ۷ صبح فردا ثبت شدند؛ ترکیب دائمی و PIN تغییر نکرد." });
      }
      case "process.set": {
        const tag = str(p.tag, 20);
        const meta = PROCESS_PARAMS.find((x) => x.tag === tag);
        if (!meta) throw badRequest("پارامتر نامعتبر است");
        const freeEntry = ["FIT-001", "LT-01", "LT-02"].includes(tag);
        const value = num(p.value, freeEntry);
        // The 0–500 cm tank range is a reference, not a block on measurements.
        // Alert thresholds remain independently configured by the administrator.
        if (!freeEntry) inRange(value, PROCESS_LIMITS[tag] ?? [-1e9, 1e9], meta.label, meta.unit);
        const thresholds = await getProcessThresholds();
        const severity = thresholdSeverity(value, thresholds[tag]);
        await runTx(async (d) => {
          // Coordinate with the archive mover so a read/update cannot race a
          // move to the historical table and silently lose a correction.
          await d.execute(sql`select pg_advisory_xact_lock(hashtext('pumpstation-readings-archive'))`);
          const archived = (await d.select({ id: processReadingsArchive.id }).from(processReadingsArchive).where(and(eq(processReadingsArchive.day, day), eq(processReadingsArchive.intervalIndex, interval), eq(processReadingsArchive.tag, tag))).limit(1))[0];
          if (archived) throw badRequest("این قرائت در بایگانی است؛ اصلاح آن در حال حاضر غیرفعال است تا مقدار قبلی حفظ شود");
          const existing = (await d.select().from(processReadings).where(and(eq(processReadings.day, day), eq(processReadings.intervalIndex, interval), eq(processReadings.tag, tag))).limit(1))[0];
          if (existing) {
            if (existing.value !== value) {
              await audit(shiftKey, "process", tag, tag, existing.value, value, d);
              await d.update(processReadings).set({ value, updatedAt: jalaliNow(), shiftKey }).where(eq(processReadings.id, existing.id));
            }
          } else {
            await d.insert(processReadings).values({ day, intervalIndex: interval, tag, value, shiftKey, recordedAt: jalaliNow(), updatedAt: jalaliNow() }).onConflictDoNothing();
          }
          if (severity !== "ok") {
            await addAlert({ tag, param: tag, label: meta.label, value, severity, message: `${tag} / ${meta.label} = ${value} ${meta.unit} — خارج از ${severity === "critical" ? "حد بحرانی" : "حد هشدار"}`, day, shiftKey }, d);
          } else {
            await resolveAlerts(tag, tag, day, d);
          }
          await logActivity(shiftKey, "ثبت پارامتر فرآیندی", `${tag} = ${value} — ${day} ساعت ${intervalLabel}`, d);
        });
        return Response.json({ ok: true });
      }

      case "process.batch": {
        const rawValues = p.values;
        if (!Array.isArray(rawValues) || rawValues.length < 1 || rawValues.length > PROCESS_PARAMS.length) throw badRequest("یک تا هفت مقدار فرایندی وارد کنید");
        const seen = new Set<string>();
        const values = rawValues.map((raw) => {
          const item = raw as Record<string, unknown>;
          const tag = str(item.tag, 20);
          const meta = PROCESS_PARAMS.find((x) => x.tag === tag);
          if (!meta || seen.has(tag)) throw badRequest("پارامتر نامعتبر یا تکراری در فهرست ثبت است");
          seen.add(tag);
          const freeEntry = ["FIT-001", "LT-01", "LT-02"].includes(tag);
          const value = num(item.value, freeEntry);
          if (!freeEntry) inRange(value, PROCESS_LIMITS[tag] ?? [-1e9, 1e9], meta.label, meta.unit);
          return { tag, value, meta };
        });
        const thresholds = await getProcessThresholds();
        await runTx(async (d) => {
          await d.execute(sql`select pg_advisory_xact_lock(hashtext('pumpstation-readings-archive'))`);
          for (const item of values) {
            const { tag, value, meta } = item;
            const archived = (await d.select({ id: processReadingsArchive.id }).from(processReadingsArchive).where(and(eq(processReadingsArchive.day, day), eq(processReadingsArchive.intervalIndex, interval), eq(processReadingsArchive.tag, tag))).limit(1))[0];
            if (archived) throw badRequest(`قرائت ${tag} در بایگانی است و این بازه فعلاً قابل‌ویرایش نیست`);
            const existing = (await d.select().from(processReadings).where(and(eq(processReadings.day, day), eq(processReadings.intervalIndex, interval), eq(processReadings.tag, tag))).limit(1))[0];
            if (existing && existing.value !== value) {
              await audit(shiftKey, "process", tag, tag, existing.value, value, d);
              await d.update(processReadings).set({ value, updatedAt: jalaliNow(), shiftKey }).where(eq(processReadings.id, existing.id));
            } else if (!existing) {
              await d.insert(processReadings).values({ day, intervalIndex: interval, tag, value, shiftKey, recordedAt: jalaliNow(), updatedAt: jalaliNow() }).onConflictDoNothing();
            }
            const severity = thresholdSeverity(value, thresholds[tag]);
            if (severity !== "ok") await addAlert({ tag, param: tag, label: meta.label, value, severity, message: `${tag} / ${meta.label} = ${value} ${meta.unit} — خارج از ${severity === "critical" ? "حد بحرانی" : "حد هشدار"}`, day, shiftKey }, d);
            else await resolveAlerts(tag, tag, day, d);
            await logActivity(shiftKey, "ثبت پارامتر فرایندی", `${tag} = ${value} — ${day} ساعت ${intervalLabel}`, d);
          }
        });
        return Response.json({ ok: true, message: `${values.length} پارامتر فرایندی ثبت شد` });
      }

      case "total.set": {
        const value = num(p.value);
        inRange(value, TOTAL_LIMITS, "توتال روزانه", "m³");
        await runTx(async (d) => {
          // PostgreSQL permits concurrent transactions to both observe an empty day;
          // serialize this day before the read/insert to avoid a unique(day) race.
          await d.execute(sql`select pg_advisory_xact_lock(hashtext(${`daily-total:${day}`}))`);
          const existing = (await d.select().from(dailyTotals).where(eq(dailyTotals.day, day)).limit(1))[0];
          if (existing) {
            await audit(shiftKey, "total", "TOTAL-FIT", "total", existing.value, value, d);
            await d.update(dailyTotals).set({ value, updatedAt: jalaliNow(), shiftKey }).where(eq(dailyTotals.id, existing.id));
          } else {
            await d.insert(dailyTotals).values({ day, value, shiftKey, recordedAt: jalaliNow(), updatedAt: jalaliNow() });
          }
          await logActivity(shiftKey, "ثبت توتال روزانه", `${day} = ${value} m³`, d);
        });
        return Response.json({ ok: true });
      }

      case "motor.values": {
        const tag = str(p.tag, 10);
        if (!MOTORS.some((m) => m.tag === tag)) throw badRequest("موتور نامعتبر است");
        const values = (p.values ?? {}) as Record<string, unknown>;
        const recShift = await resolveRecordShift(day);
        const cfg = await getAllSettings();
        let saved = 0;
        await runTx(async (d) => {
          await d.execute(sql`select pg_advisory_xact_lock(hashtext('pumpstation-readings-archive'))`);
          for (const [param, raw] of Object.entries(values)) {
            const meta = MOTOR_PARAMS.find((x) => x.key === param);
            if (!meta || raw === "" || raw === null || raw === undefined) continue;
            const value = num(raw);
            // محدودهٔ فیزیکی بر اساس نوع پارامتر (جریان/دما/یاتاقان/لرزش)
            inRange(value, MOTOR_TYPE_LIMITS[meta.type] ?? [-1e9, 1e9], `${tag} / ${meta.label}`, meta.unit);
            const archived = (await d.select({ id: motorReadingsArchive.id }).from(motorReadingsArchive).where(and(eq(motorReadingsArchive.tag, tag), eq(motorReadingsArchive.day, day), eq(motorReadingsArchive.intervalIndex, interval), eq(motorReadingsArchive.param, param))).limit(1))[0];
            if (archived) throw badRequest("این قرائت موتور در بایگانی است؛ اصلاح آن در حال حاضر غیرفعال است تا مقدار قبلی حفظ شود");
            const existing = (await d.select().from(motorReadings).where(and(eq(motorReadings.tag, tag), eq(motorReadings.day, day), eq(motorReadings.intervalIndex, interval), eq(motorReadings.param, param))).limit(1))[0];
            if (existing) {
              await audit(recShift.shiftKey, "motor", tag, param, existing.value, value, d);
              await d.update(motorReadings).set({ value, updatedAt: jalaliNow(), shiftKey: recShift.shiftKey }).where(eq(motorReadings.id, existing.id));
            } else {
              await d.insert(motorReadings).values({ tag, day, intervalIndex: interval, param, value, shiftKey: recShift.shiftKey, recordedAt: jalaliNow(), updatedAt: jalaliNow() }).onConflictDoNothing();
            }
            saved += 1;
            const limit =
              meta.type === "vib" ? { warn: cfg.vibWarn, crit: cfg.vibCrit, label: `لرزش ${meta.label}`, unit: "mm/s" }
              : meta.type === "bearing" ? { warn: cfg.bearingWarn, crit: cfg.bearingCrit, label: `دمای ${meta.label}`, unit: "°C" }
              : meta.type === "temp" ? { warn: cfg.windingWarn, crit: cfg.windingCrit, label: `دمای سیم‌پیچ ${meta.key}`, unit: "°C" }
              : { warn: cfg.currentWarn, crit: cfg.currentCrit, label: `جریان ${meta.label}`, unit: "A" };
            const severity = value > limit.crit ? "critical" : value > limit.warn ? "warning" : "ok";
            if (severity !== "ok") {
              await addAlert({ tag, param, label: limit.label, value, severity, message: `${tag} / ${limit.label} = ${value} ${limit.unit} — بالاتر از حد ${severity === "critical" ? "بحرانی" : "هشدار"}`, day, shiftKey: recShift.shiftKey }, d);
            } else {
              await resolveAlerts(tag, param, day, d);
            }
          }
          if (!saved) throw badRequest("هیچ مقداری برای ثبت وارد نشده است");
          await logActivity(shiftKey, "ثبت داده موتور", `${tag} — ${saved} پارامتر — ${day} ساعت ${intervalLabel} (${recShift.shift.label})`, d);
        });
        return Response.json({ ok: true, message: `${saved} مقدار ثبت شد` });
      }

      case "motor.state": {
        const tag = str(p.tag, 10);
        const state = str(p.state, 10);
        if (!["on", "off", "service"].includes(state)) throw badRequest("وضعیت نامعتبر است");
        const reason = str(p.reason, 500);
        if (state === "service" && reason.trim().length < 3) throw badRequest("برای ثبت وضعیت سرویس، شرح حداقل ۳ نویسه‌ای لازم است");
        const recShift = await resolveRecordShift(day);
        const nowMs = Date.now();
        const now = new Date(nowMs);
        const stateChangedAt = now.toISOString();
        let changed = false;
        let reportId = 0;
        await runTx(async (d) => {
          const row = (await d.select().from(motors).where(eq(motors.tag, tag)).limit(1))[0];
          if (!row) throw badRequest("موتور پیدا نشد");
          if (row.state === state) return;
          changed = true;
          const totalHours = lifetimeOf(row, await loadMotorLogs(d, tag), nowMs);
          await d.update(motors).set({ state, totalHours, stateChangedAt }).where(eq(motors.tag, tag));
          await d.insert(motorStateLogs).values({ tag, fromState: row.state, toState: state, at: jalaliNow(now), shiftKey: recShift.shiftKey });
          await d.update(equipment).set({ status: state === "service" ? "in_service" : "ready", updatedAt: jalaliNow(now) }).where(eq(equipment.tag, tag));
          if (state === "service" && reason) {
            await d.insert(equipmentReports).values({ tag, kind: "service", reason, operator: recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow(now) });
            await d.update(equipment).set({ description: reason, descriptionAt: jalaliNow(now), descriptionBy: recShift.shift.label }).where(eq(equipment.tag, tag));
          }
          if (state === "service" || row.state === "service") {
            const title = state === "service" ? `شروع سرویس ${tag} — ${day}` : `پایان وضعیت سرویس ${tag} — ${day}`;
            reportId = await createReport({
              kind: "motor_state", day, shift: recShift.shift, title,
              payload: { tag, pumpTag: row.pumpTag, fromState: row.state, toState: state, reason, changedAt: jalaliNow(now), shiftLabel: `${recShift.shift.label} — ${recShift.shift.members.join(" و ")}` },
            }, d);
          }
          await logActivity(shiftKey, "تغییر وضعیت موتور", `${tag}: ${MOTOR_STATE_FA[row.state]} ← ${MOTOR_STATE_FA[state]}${reason ? ` — ${reason}` : ""}`, d);
        });
        if (reportId) await persistReportFileSafely(reportId);
        return Response.json({ ok: true, ...(changed ? {} : { unchanged: true }), ...(reportId ? { reportId } : {}) });
      }

      case "motor.hours": {
        const tag = str(p.tag, 10);
        const hours = num(p.hours);
        if (hours < 0) throw badRequest("شمارندهٔ موتور نمی‌تواند منفی باشد");
        const now = new Date();
        await runTx(async (d) => {
          const row = (await d.select().from(motors).where(eq(motors.tag, tag)).limit(1))[0];
          if (!row) throw badRequest("موتور پیدا نشد");
          // Compare against the accrued counter, not the stale baseline stored
          // when the motor last changed state. Otherwise an operator can lose
          // hours accrued while the computer was off without an admin correction.
          const motorLogs = await loadMotorLogs(d, tag);
          const currentHours = lifetimeOf(row, motorLogs, now.getTime());
          if (hours < currentHours && !isAdmin) throw forbidden("شمارنده کمتر از مقدار فعلی است؛ اصلاح فقط توسط ادمین با ذکر دلیل");
          if (hours < currentHours && !str(p.reason)) throw badRequest("برای اصلاح شمارنده، دلیل را بنویسید");
          await audit(shiftKey, "hours", tag, "HMI", currentHours, hours, d);
          const anchor = resolveMotorAnchor(row);
          const onTimeBaseHours = anchor.baseAtMs === null ? 0 : motorOnTimeMs(motorLogs, anchor.baseAtMs, now.getTime(), anchor.baseState) / 3_600_000;
          await d.update(motors).set({ totalHours: hours, hoursBase: hours - onTimeBaseHours, ...(row.state === "on" ? { stateChangedAt: now.toISOString() } : {}) }).where(eq(motors.tag, tag));
          const delta = Math.round((hours - currentHours) * 100) / 100;
          if (delta !== 0) await d.insert(motorStateLogs).values({ tag, fromState: row.state, toState: row.state, at: jalaliNow(now), shiftKey, hoursDelta: delta });
          await logActivity(shiftKey, hours < currentHours ? "اصلاح شمارنده HMI (ادمین)" : "ثبت شمارنده HMI", `${tag}: ${currentHours} ← ${hours} ${str(p.reason)}`, d);
        });
        return Response.json({ ok: true });
      }

      case "motor.service": {
        const tag = str(p.tag, 10);
        const enteredHours = p.hours === undefined || p.hours === "" ? null : num(p.hours);
        if (enteredHours !== null && enteredHours < 0) throw badRequest("شمارندهٔ موتور نمی‌تواند منفی باشد");
        const recShift = await resolveRecordShift(day);
        const now = new Date();
        const workers = "";
        const note = str(p.note, 1500);
        const brushRaw = (p.brush ?? {}) as Record<string, unknown>;
        const brush: Record<string, number> = {};
        for (const ph of ["U", "V", "W"]) for (let i = 1; i <= 8; i += 1) {
          const v = optNum(brushRaw[`${ph}${i}`]);
          if (v !== null) brush[`${ph}${i}`] = v;
        }
        const rid = await runTx(async (d) => {
          // Read inside the transaction: service HMI is the historical baseline,
          // not a reason to roll back the current running counter or status.
          const row = (await d.select().from(motors).where(eq(motors.tag, tag)).limit(1))[0];
          if (!row) throw badRequest("موتور پیدا نشد");
          const currentHours = lifetimeOf(row, await loadMotorLogs(d, tag), now.getTime());
          const hours = enteredHours ?? currentHours;
          const totalHours = Math.max(currentHours, hours);
          const sid = (await d.insert(motorServices).values({ tag, day, hours, workers, note, brush, at: jalaliNow(), shiftKey: recShift.shiftKey, shiftLabel: recShift.shift.label, serviceKind: "monthly" }).returning({ id: motorServices.id }))[0].id;
          const anchor = resolveMotorAnchor(row);
          const hoursBase = totalHours > currentHours ? anchor.hoursBase + (totalHours - currentHours) : anchor.hoursBase;
          await d.update(motors).set({ totalHours, hoursBase, lastServiceHours: hours, ...(row.state === "on" ? { stateChangedAt: now.toISOString() } : {}) }).where(eq(motors.tag, tag));
          const serviceDelta = Math.round((totalHours - currentHours) * 100) / 100;
          if (serviceDelta !== 0) await d.insert(motorStateLogs).values({ tag, fromState: row.state, toState: row.state, at: jalaliNow(now), shiftKey: recShift.shiftKey, hoursDelta: serviceDelta });
          await d.insert(equipmentReports).values({ tag, kind: "motor_service", reason: `سرویس ماهانه — ساعت ${hours}${note ? ` — ${note}` : ""}`, operator: workers || recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow(now) });
          await d.update(equipment).set({ description: `سرویس ماهانه انجام شد (ساعت ${hours})${note ? ` — ${note}` : ""}`, descriptionAt: jalaliNow(now), descriptionBy: workers || recShift.shift.label, updatedAt: jalaliNow(now) }).where(eq(equipment.tag, tag));
          const latest = await latestMotorRecords(tag, d);
          const reportId = await createReport({ kind: "motor_service", day, shift: recShift.shift, title: `سرویس موتور ${tag} — ${day}`, payload: { serviceId: sid, tag, pumpTag: row.pumpTag, day, hours, shiftLabel: `${recShift.shift.label} — ${recShift.shift.members.join(" و ")}`, note, brush, megger: latest.megger, oil: latest.oil, generatedAt: jalaliNow() } }, d);
          await d.update(motorServices).set({ reportId }).where(eq(motorServices.id, sid));
          await logActivity(shiftKey, "ثبت سرویس موتور", `${tag} — ساعت ${hours} (${recShift.shift.label})`, d);
          return reportId;
        });
        await persistReportFileSafely(rid);
        return Response.json({ ok: true, id: rid, message: "سرویس ثبت و گزارش آن در پوشهٔ گزارش‌ها ذخیره شد" });
      }

      case "motor.overhaul": {
        const tag = str(p.tag, 10);
        const row = (await db.select().from(motors).where(eq(motors.tag, tag)).limit(1))[0];
        if (!row) throw badRequest("موتور اصلی پیدا نشد");
        const recShift = await resolveRecordShift(day);
        const hours = num(p.hours);
        const workers = str(p.workers, 200);
        const note = str(p.note, 3000);
        if (hours < 0) throw badRequest("ساعت کارکرد نمی‌تواند منفی باشد");
        const result = await runTx(async (d) => {
          const id = (await d.insert(motorServices).values({ tag, day, hours, workers, note, brush: {}, at: jalaliNow(), shiftKey: recShift.shiftKey, shiftLabel: recShift.shift.label, serviceKind: "overhaul" }).returning({ id: motorServices.id }))[0].id;
          await d.insert(equipmentReports).values({ tag, kind: "motor_overhaul", reason: `اورهال موتور — ساعت ${hours}${note ? ` — ${note}` : ""}`, operator: workers || recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow() });
          const reportId = await createReport({ kind: "motor_overhaul", day, shift: recShift.shift, title: `سرویس اورهال ${tag} — ${day}`, payload: { overhaulId: id, tag, pumpTag: row.pumpTag, day, hours, workers, note, shiftLabel: `${recShift.shift.label} — ${recShift.shift.members.join(" و ")}`, generatedAt: jalaliNow() } }, d);
          await d.update(motorServices).set({ reportId }).where(eq(motorServices.id, id));
          await logActivity(shiftKey, "ثبت سرویس اورهال موتور", `${tag} — ساعت ${hours} (${recShift.shift.label})`, d);
          return { id, reportId };
        });
        await persistReportFileSafely(result.reportId);
        return Response.json({ ok: true, id: result.reportId, overhaulId: result.id, message: "سابقهٔ اورهال ثبت و در پوشهٔ گزارش‌ها ذخیره شد" });
      }

      case "motor.megger": {
        const tag = str(p.tag, 10);
        if (!MOTORS.some((m) => m.tag === tag)) throw badRequest("موتور نامعتبر است");
        const recShift = await resolveRecordShift(day);
        // ولتاژ تست آزاد است (همان مقداری که تست با آن انجام شده؛ مثل ۲۰۰۰ رتور / ۵۰۰۰ استاتور)
        const testVoltage = Math.round(Number(p.testVoltage ?? 1000));
        if (!Number.isFinite(testVoltage) || testVoltage < 10 || testVoltage > 20000) throw badRequest("ولتاژ تست نامعتبر است");
        const rotorRaw = p.testVoltageRotor;
        const testVoltageRotor = rotorRaw === undefined || rotorRaw === "" || rotorRaw === null ? testVoltage : Math.round(Number(rotorRaw));
        if (!Number.isFinite(testVoltageRotor) || testVoltageRotor < 10 || testVoltageRotor > 20000) throw badRequest("ولتاژ تست رتور نامعتبر است");
        const unit = p.unit === "GΩ" ? "GΩ" : "MΩ";
        const mu = (v: unknown) => (v === "GΩ" ? "GΩ" : "MΩ");
        const humidity = optNum(p.humidity);
        if (humidity !== null && (humidity < 0 || humidity > 100)) throw badRequest("رطوبت محیط باید بین ۰ تا ۱۰۰ باشد");
        const buildWinding = (r60: unknown, r30: unknown, u60: unknown, u30: unknown, dar: unknown, cap: unknown, r10: unknown, u10: unknown, manualPi: unknown) => {
          const r60v = optNum(r60);
          const r30v = optNum(r30);
          const r10v = optNum(r10);
          const u60n = mu(u60);
          const u30n = mu(u30);
          const u10n = mu(u10);
          const manualDar = optNum(dar);
          // PI خودکار: مقاومت ۱۰ دقیقه ÷ مقاومت ۱ دقیقه (اگر PI دستی قدیمی فرستاده شده باشد همان ملاک است)
          const pi = optNum(manualPi) ?? computePi(toMohm(r60v, u60n), toMohm(r10v, u10n));
          return { r60: r60v, r30: r30v, r10: r10v, u60: u60n, u30: u30n, u10: u10n, dar: manualDar, pi, cap: optNum(cap) };
        };
        const sU = buildWinding(p.statorU, p.statorU30, p.statorU60Unit ?? p.unit, p.statorU30Unit, p.statorUDar, p.statorUCapNf, p.statorU10, p.statorU10Unit, p.piStatorU);
        const sV = buildWinding(p.statorV, p.statorV30, p.statorV60Unit ?? p.unit, p.statorV30Unit, p.statorVDar, p.statorVCapNf, p.statorV10, p.statorV10Unit, p.piStatorV);
        const sW = buildWinding(p.statorW, p.statorW30, p.statorW60Unit ?? p.unit, p.statorW30Unit, p.statorWDar, p.statorWCapNf, p.statorW10, p.statorW10Unit, p.piStatorW);
        const rU = buildWinding(p.rotorU, p.rotorU30, p.rotorU60Unit ?? p.unit, p.rotorU30Unit, p.rotorUDar, p.rotorUCapNf, p.rotorU10, p.rotorU10Unit, p.piRotor);
        const rV = buildWinding(p.rotorV, p.rotorV30, p.rotorV60Unit ?? p.unit, p.rotorV30Unit, p.rotorVDar, p.rotorVCapNf, p.rotorV10, p.rotorV10Unit, p.piRotorV);
        const rW = buildWinding(p.rotorW, p.rotorW30, p.rotorW60Unit ?? p.unit, p.rotorW30Unit, p.rotorWDar, p.rotorWCapNf, p.rotorW10, p.rotorW10Unit, p.piRotorW);
        const rec = {
          tag, day, testVoltage, testVoltageRotor, unit, humidity,
          statorU: sU.r60, statorV: sV.r60, statorW: sW.r60,
          rotorU: rU.r60, rotorV: rV.r60, rotorW: rW.r60,
          statorU30: sU.r30, statorV30: sV.r30, statorW30: sW.r30,
          rotorU30: rU.r30, rotorV30: rV.r30, rotorW30: rW.r30,
          statorU60Unit: sU.u60, statorV60Unit: sV.u60, statorW60Unit: sW.u60,
          rotorU60Unit: rU.u60, rotorV60Unit: rV.u60, rotorW60Unit: rW.u60,
          statorU30Unit: sU.u30, statorV30Unit: sV.u30, statorW30Unit: sW.u30,
          rotorU30Unit: rU.u30, rotorV30Unit: rV.u30, rotorW30Unit: rW.u30,
          statorUDar: sU.dar, statorVDar: sV.dar, statorWDar: sW.dar,
          rotorUDar: rU.dar, rotorVDar: rV.dar, rotorWDar: rW.dar,
          statorUCapNf: sU.cap, statorVCapNf: sV.cap, statorWCapNf: sW.cap,
          rotorUCapNf: rU.cap, rotorVCapNf: rV.cap, rotorWCapNf: rW.cap,
          statorU10: sU.r10, statorV10: sV.r10, statorW10: sW.r10,
          rotorU10: rU.r10, rotorV10: rV.r10, rotorW10: rW.r10,
          statorU10Unit: sU.u10, statorV10Unit: sV.u10, statorW10Unit: sW.u10,
          rotorU10Unit: rU.u10, rotorV10Unit: rV.u10, rotorW10Unit: rW.u10,
          windingTemp: optNum(p.windingTemp), pi: optNum(p.pi),
          piStatorU: sU.pi, piStatorV: sV.pi, piStatorW: sW.pi, piRotor: rU.pi, piRotorV: rV.pi, piRotorW: rW.pi,
          workers: "", note: str(p.note, 1000), at: jalaliNow(), shiftKey: recShift.shiftKey,
        };
        if ([sU.r60, sV.r60, sW.r60, rU.r60, rV.r60, rW.r60, sU.r30, sV.r30, sW.r30, rU.r30, rV.r30, rW.r30, sU.r10, sV.r10, sW.r10, rU.r10, rV.r10, rW.r10, sU.cap, sV.cap, sW.cap, rU.cap, rV.cap, rW.cap, humidity, rec.windingTemp, rec.pi, rec.piStatorU, rec.piStatorV, rec.piStatorW, rec.piRotor, rec.piRotorV, rec.piRotorW].every((v) => v === null)) throw badRequest("حداقل یک مقدار تست را وارد کنید");
        const id = (await db.insert(meggerTests).values(rec).returning({ id: meggerTests.id }))[0].id;
        const rid = await createReport({ kind: "megger", day, shift: recShift.shift, title: `تست مگر ${tag} — ${day}`, payload: { ...rec, meggerId: id, shiftLabel: `${recShift.shift.label} — ${recShift.shift.members.join(" و ")}`, generatedAt: jalaliNow() } });
        await logActivity(shiftKey, "ثبت تست مگر", `${tag} — ${testVoltage}/${testVoltageRotor} V (${recShift.shift.label})`);
        return Response.json({ ok: true, id: rid });
      }

      case "motor.oil": {
        const tag = str(p.tag, 10);
        if (!MOTORS.some((m) => m.tag === tag)) throw badRequest("موتور نامعتبر است");
        const recShift = await resolveRecordShift(day);
        const rec = { tag, day, hours: optNum(p.hours) ?? 0, note: str(p.note, 1000), at: jalaliNow(), shiftKey: recShift.shiftKey };
        await db.insert(oilChanges).values(rec);
        const rid = await createReport({ kind: "oil", day, shift: recShift.shift, title: `تعویض روغن پمپ ${tag} — ${day}`, payload: { ...rec, shiftLabel: `${recShift.shift.label} — ${recShift.shift.members.join(" و ")}`, generatedAt: jalaliNow() } });
        await logActivity(shiftKey, "ثبت تعویض روغن", `${tag} — ساعت ${rec.hours} (${recShift.shift.label})`);
        return Response.json({ ok: true, id: rid });
      }

      case "equipment.status": {
        const tag = str(p.tag, 40);
        const status = str(p.status, 20);
        const reason = str(p.reason, 1500);
        if (!["ready", "in_service"].includes(status)) throw badRequest("وضعیت نامعتبر است");
        const row = (await db.select().from(equipment).where(eq(equipment.tag, tag)).limit(1))[0];
        if (!row) throw badRequest("تجهیز پیدا نشد");
        if (status === "in_service" && reason.length < 3) throw badRequest("برای «در حال سرویس» توضیحات/دلیل سرویس را بنویسید");
        const recShift = await resolveRecordShift(day);
        await runTx(async (d) => {
          await d.update(equipment).set({ status, description: reason || row.description, descriptionAt: reason ? jalaliNow() : row.descriptionAt, descriptionBy: reason ? recShift.shift.label : row.descriptionBy, updatedAt: jalaliNow() }).where(eq(equipment.tag, tag));
          await d.insert(equipmentReports).values({ tag, kind: status === "in_service" ? "service" : "ready", reason: reason || "بازگشت به آماده به کار", operator: recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow() });
          if (row.isMotor) {
            const motor = (await d.select().from(motors).where(eq(motors.tag, tag)).limit(1))[0];
            if (motor) {
              const nowMs = Date.now();
              const now = new Date(nowMs);
              const nextState = status === "in_service" ? "service" : "off";
              const totalHours = lifetimeOf(motor, await loadMotorLogs(d, tag), nowMs);
              await d.update(motors).set({ state: nextState, totalHours, stateChangedAt: now.toISOString() }).where(eq(motors.tag, tag));
              if (motor.state !== nextState) await d.insert(motorStateLogs).values({ tag, fromState: motor.state, toState: nextState, at: jalaliNow(now), shiftKey: recShift.shiftKey });
            }
          }
          await logActivity(shiftKey, status === "in_service" ? "تجهیز به حال سرویس رفت" : "تجهیز آماده به کار شد", `${tag} — ${reason}`, d);
        });
        return Response.json({ ok: true });
      }

      case "equipment.report": {
        const tag = str(p.tag, 40);
        const reason = str(p.reason, 1500);
        if (reason.length < 3) throw badRequest("متن گزارش سرویس را بنویسید");
        const row = (await db.select().from(equipment).where(eq(equipment.tag, tag)).limit(1))[0];
        if (!row) throw badRequest("تجهیز پیدا نشد");
        const recShift = await resolveRecordShift(day);
        await db.insert(equipmentReports).values({ tag, kind: "report", reason, operator: recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow() });
        await db.update(equipment).set({ description: reason, descriptionAt: jalaliNow(), descriptionBy: recShift.shift.label, updatedAt: jalaliNow() }).where(eq(equipment.tag, tag));
        await logActivity(shiftKey, "گزارش سرویس دستی", `${tag} — ${reason}`);
        return Response.json({ ok: true });
      }

      case "equipment.save": {
        requireAdmin();
        const id = p.id ? Number(p.id) : null;
        const tag = str(p.tag, 40).toUpperCase();
        if (tag.length < 2) throw badRequest("تگ تجهیز را وارد کنید");
        const category = str(p.category, 100);
        if (!CATEGORIES.includes(category) && !category) throw badRequest("دسته را انتخاب کنید");
        const data = {
          tag, name: str(p.name, 200) || tag, category, spec: str(p.spec, 400), plate: str(p.plate, 400), partNumbers: str(p.partNumbers, 600), location: str(p.location, 200),
          isAux: p.isAux === true, safetyCritical: p.safetyCritical === true, updatedAt: jalaliNow(),
        };
        const dup = (await db.select().from(equipment).where(eq(equipment.tag, tag)).limit(1))[0];
        if (id) {
          if (dup && dup.id !== id) throw badRequest("این تگ برای تجهیز دیگری ثبت شده است");
          await db.update(equipment).set(data).where(eq(equipment.id, id));
          await logActivity(shiftKey, "ویرایش رکورد تجهیز", tag);
        } else {
          if (dup) throw badRequest("این تگ قبلاً ثبت شده است");
          await db.insert(equipment).values({ ...data, status: "ready", description: "", descriptionAt: "", descriptionBy: "", deletedAt: "" });
          await logActivity(shiftKey, "افزودن رکورد تجهیز", `${tag} — ${category}`);
        }
        return Response.json({ ok: true });
      }

      case "equipment.delete": {
        requireAdmin();
        const id = Number(p.id);
        const row = (await db.select().from(equipment).where(eq(equipment.id, id)).limit(1))[0];
        if (!row) throw badRequest("تجهیز پیدا نشد");
        if (row.isMotor) throw badRequest("موتورهای اصلی حذف‌شدنی نیستند");
        if (row.safetyCritical) throw badRequest("تجهیز ایمنی‌حیاتی حذف‌شدنی نیست؛ فقط مشخصات آن را ویرایش کنید");
        await db.update(equipment).set({ deletedAt: jalaliNow(), updatedAt: jalaliNow() }).where(eq(equipment.id, id));
        await logActivity(shiftKey, "حذف (نرم) تجهیز", `${row.tag} — ${str(p.reason, 300)}`);
        return Response.json({ ok: true, message: "تجهیز از فهرست برداشته شد (سابقه حفظ می‌شود)" });
      }

      case "pm.schedule": {
        requireAdmin();
        const tag = str(p.tag, 40);
        const row = (await db.select({ tag: equipment.tag }).from(equipment).where(and(eq(equipment.tag, tag), eq(equipment.deletedAt, ""))).limit(1))[0];
        if (!row) throw badRequest("تجهیز فعال پیدا نشد");
        const interval = Number(p.interval);
        const unit = str(p.unit, 10);
        const nextDueDay = str(p.nextDueDay, 10);
        const remindDays = Number(p.remindDays ?? 7);
        if (!Number.isInteger(interval) || interval < 1 || interval > 120) throw badRequest("دورهٔ PM باید عدد صحیح بین ۱ تا ۱۲۰ باشد");
        if (!["day", "week", "month", "year"].includes(unit)) throw badRequest("واحد دورهٔ PM نامعتبر است");
        if (!isValidJalaliDay(nextDueDay)) throw badRequest("تاریخ سررسید باید شمسی و معتبر باشد؛ نمونه: ۱۴۰۵/۰۸/۱۳");
        if (!Number.isInteger(remindDays) || remindDays < 0 || remindDays > 90) throw badRequest("هشدار پیش از موعد باید بین صفر تا ۹۰ روز باشد");
        await runTx(async (d) => {
          const current = (await d.select().from(settings).where(eq(settings.key, "pmSchedules")).limit(1))[0];
          const schedules = current?.value && typeof current.value === "object" && !Array.isArray(current.value) ? current.value as Record<string, unknown> : {};
          const next = { ...schedules, [tag]: { interval, unit, nextDueDay, remindDays } };
          await d.insert(settings).values({ key: "pmSchedules", value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next } });
          await logActivity(shiftKey, "تنظیم برنامهٔ هشدار PM", `${tag} — هر ${interval} ${unit} — سررسید ${nextDueDay}`, d);
        });
        return Response.json({ ok: true, message: `برنامهٔ هشدار PM برای ${tag} ذخیره شد` });
      }

      case "pm.template": {
        requireAdmin();
        const id = p.id ? Number(p.id) : null;
        const category = str(p.category, 100);
        const name = str(p.name, 200);
        const items = Array.isArray(p.items) ? p.items.map((x) => str(x, 200)).filter(Boolean) : [];
        if (!name || !items.length) throw badRequest("نام قالب و حداقل یک آیتم لازم است");
        if (id) await db.update(pmTemplates).set({ category, name, items, updatedAt: jalaliNow() }).where(eq(pmTemplates.id, id));
        else await db.insert(pmTemplates).values({ category, name, items, updatedAt: jalaliNow() });
        await logActivity(shiftKey, "ویرایش قالب PM", `${category} — ${name}`);
        return Response.json({ ok: true });
      }

      case "pm.record": {
        const tag = str(p.tag, 40);
        const row = (await db.select().from(equipment).where(eq(equipment.tag, tag)).limit(1))[0];
        if (!row) throw badRequest("تجهیز پیدا نشد");
        const results = (p.results ?? {}) as Record<string, unknown>;
        const templateName = str(p.templateName, 200);
        const stage = String(p.stage ?? "1");
        if (!["1", "2"].includes(stage)) throw badRequest("مرحلهٔ PM نامعتبر است");
        const template = (await db.select().from(pmTemplates).where(eq(pmTemplates.name, templateName)).limit(1))[0];
        const items = template?.items ?? Object.keys(results).map((x) => str(x, 200));
        const clean: Record<string, string> = Object.fromEntries(items.map((item) => [item, ""]));
        for (const [k, v] of Object.entries(results)) {
          const key = str(k, 200);
          if (items.includes(key)) clean[key] = str(v, 300);
        }
        if (!Object.values(clean).some(Boolean)) throw badRequest("حداقل یک آیتم چک‌لیست را تکمیل کنید");
        const recShift = await resolveRecordShift(day);
        const rec = { tag, templateName, stage, results: clean, workers: str(p.workers, 200), note: str(p.note, 1500), day, at: jalaliNow(), shiftKey: recShift.shiftKey };
        const advancesSchedule = stage === "2" || !templateName.includes("ماهیانه");
        let scheduleUpdated = false;
        const rid = await runTx(async (d) => {
          const id = (await d.insert(pmRecords).values(rec).returning({ id: pmRecords.id }))[0].id;
          if (advancesSchedule) {
            const scheduleRow = (await d.select().from(settings).where(eq(settings.key, "pmSchedules")).limit(1))[0];
            const schedules = scheduleRow?.value && typeof scheduleRow.value === "object" && !Array.isArray(scheduleRow.value) ? scheduleRow.value as Record<string, unknown> : {};
            const schedule = schedules[tag] as { interval?: unknown; unit?: unknown; nextDueDay?: unknown; remindDays?: unknown } | undefined;
            if (schedule && Number.isInteger(schedule.interval) && Number(schedule.interval) >= 1 && ["day", "week", "month", "year"].includes(String(schedule.unit))) {
              schedules[tag] = { ...schedule, nextDueDay: addIntervalToDay(day, Number(schedule.interval), schedule.unit as "day" | "week" | "month" | "year") };
              await d.update(settings).set({ value: schedules }).where(eq(settings.key, "pmSchedules"));
              scheduleUpdated = true;
            }
          }
          await d.insert(equipmentReports).values({ tag, kind: "pm", reason: `PM: ${rec.templateName}${rec.note ? ` — ${rec.note}` : ""}`, operator: rec.workers || recShift.shift.label, shiftKey: recShift.shiftKey, at: jalaliNow() });
          const monthRows = await d.select().from(pmRecords).where(sql`${pmRecords.day} like ${`${day.slice(0, 7)}/%`}`).orderBy(pmRecords.id);
          const monthlyData = monthRows.filter((r) => r.templateName === rec.templateName).map((r) => ({ tag: r.tag, stage: r.stage, day: r.day, results: r.results ?? {}, note: r.note, workers: r.workers }));
          const reportId = await createReport({ kind: "pm", day, shift: recShift.shift, title: `PM ماهیانه ${tag} — ${day}`, payload: { ...rec, items, monthlyData, pmId: id, name: row.name, spec: row.spec, category: row.category, isMotor: row.isMotor, pumpTag: row.isMotor ? row.tag.replace(/^M-/, "P-") : "", generatedAt: jalaliNow() } }, d);
          await logActivity(shiftKey, "ثبت PM", `${tag} — ${rec.templateName}`, d);
          return reportId;
        });
        await persistReportFileSafely(rid);
        const message = !advancesSchedule
          ? "مرحلهٔ اول PM ثبت شد؛ موعد بعدی پس از ثبت مرحلهٔ دوم به‌روز می‌شود"
          : scheduleUpdated
            ? "ثبت PM انجام شد؛ موعد بعدی طبق برنامه به‌روز شد"
            : "ثبت PM انجام شد؛ برای این تجهیز دورهٔ PM تعریف نشده است، پس موعد بعدی خودکار محاسبه نشد";
        return Response.json({ ok: true, id: rid, message });
      }

      case "alert.ack": {
        const id = Number(p.id);
        const kind = str(p.kind, 10);
        const row = (await db.select().from(alerts).where(eq(alerts.id, id)).limit(1))[0];
        if (!row) throw badRequest("هشدار پیدا نشد");
        if (kind === "seen") await db.update(alerts).set({ seenAt: jalaliNow(), seenShift: shift.label }).where(eq(alerts.id, id));
        else if (kind === "acted") await db.update(alerts).set({ actedAt: jalaliNow(), actedShift: shift.label, ...(row.seenAt ? {} : { seenAt: jalaliNow(), seenShift: shift.label }) }).where(eq(alerts.id, id));
        else throw badRequest("نوع تأیید نامعتبر است");
        await logActivity(shiftKey, kind === "seen" ? "تأیید «دیدم» هشدار" : "تأیید «اقدام کردم» هشدار", String(id));
        return Response.json({ ok: true });
      }

      case "alert.ackBatch": {
        const rawIds = Array.isArray(p.ids) ? p.ids : [];
        const ids = Array.from(new Set(rawIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))).slice(0, 200);
        const kind = str(p.kind, 10);
        if (!ids.length) throw badRequest("هیچ هشداری انتخاب نشده است");
        if (kind !== "seen" && kind !== "acted") throw badRequest("نوع تأیید نامعتبر است");
        const now = jalaliNow();
        await runTx(async (d) => {
          const rows = await d.select().from(alerts).where(and(inArray(alerts.id, ids), eq(alerts.resolvedAt, "")));
          for (const row of rows) {
            if (kind === "seen") {
              if (!row.seenAt) await d.update(alerts).set({ seenAt: now, seenShift: shift.label }).where(eq(alerts.id, row.id));
            } else if (!row.actedAt) {
              await d.update(alerts).set({ actedAt: now, actedShift: shift.label, ...(row.seenAt ? {} : { seenAt: now, seenShift: shift.label }) }).where(eq(alerts.id, row.id));
            }
          }
          await logActivity(shiftKey, kind === "seen" ? "تأیید دسته‌جمعی «دیدم» هشدارها" : "تأیید دسته‌جمعی «اقدام کردم» هشدارها", `${rows.length} مورد`, d);
        });
        return Response.json({ ok: true, message: `${ids.length} هشدار به‌روزرسانی شد` });
      }

      case "alert.shelve": {
        const id = Number(p.id);
        const hours = Number(p.hours ?? 2);
        const reason = str(p.reason, 300);
        if (!Number.isInteger(id) || id <= 0) throw badRequest("شناسهٔ هشدار نامعتبر است");
        if (!Number.isFinite(hours) || hours < 1 || hours > 24) throw badRequest("مدت تعلیق باید بین ۱ تا ۲۴ ساعت باشد");
        if (reason.length < 3) throw badRequest("دلیل تعلیق موقت را بنویسید (حداقل ۳ نویسه)");
        const row = (await db.select().from(alerts).where(eq(alerts.id, id)).limit(1))[0];
        if (!row || row.resolvedAt || row.actedAt) throw badRequest("این هشدار فعال نیست");
        const nowMs = Date.now();
        const untilMs = nowMs + Math.round(hours * 60 * 60 * 1000);
        const untilAt = new Date(untilMs).toLocaleTimeString("fa-IR", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit" });
        const shelvedAt = jalaliNow();
        await runTx(async (d) => {
          const cur = (await d.select().from(settings).where(eq(settings.key, "shelvedAlerts")).limit(1))[0];
          const existing = cur?.value && typeof cur.value === "object" && !Array.isArray(cur.value)
            ? { ...(cur.value as Record<string, { untilMs?: number }>) }
            : {};
          for (const [k, v] of Object.entries(existing)) {
            if (!v || typeof v.untilMs !== "number" || v.untilMs <= nowMs) delete existing[k];
          }
          existing[String(id)] = { untilMs, untilAt, reason, by: shift.label, shelvedAt } as { untilMs: number };
          await d.insert(settings).values({ key: "shelvedAlerts", value: existing }).onConflictDoUpdate({ target: settings.key, set: { value: existing } });
          await logActivity(shiftKey, "تعلیق موقت هشدار", `${row.tag} (${hours} ساعت): ${reason}`, d);
        });
        return Response.json({ ok: true, message: `هشدار به مدت ${hours} ساعت موقتاً تعلیق شد` });
      }

      case "alert.unshelve": {
        const id = Number(p.id);
        if (!Number.isInteger(id) || id <= 0) throw badRequest("شناسهٔ هشدار نامعتبر است");
        await runTx(async (d) => {
          const cur = (await d.select().from(settings).where(eq(settings.key, "shelvedAlerts")).limit(1))[0];
          const existing = cur?.value && typeof cur.value === "object" && !Array.isArray(cur.value)
            ? { ...(cur.value as Record<string, unknown>) }
            : {};
          delete existing[String(id)];
          await d.insert(settings).values({ key: "shelvedAlerts", value: existing }).onConflictDoUpdate({ target: settings.key, set: { value: existing } });
          await logActivity(shiftKey, "رفع تعلیق هشدار", String(id), d);
        });
        return Response.json({ ok: true, message: "تعلیق هشدار برداشته شد" });
      }

      case "chart.annotate": {
        const scope = p.scope === "motor" ? "motor" : "process";
        const tag = str(p.tag, 30);
        const param = str(p.param || p.tag, 30);
        const pointX = str(p.pointX, 60);
        const pointDay = str(p.day, 10);
        const note = str(p.note, 200);
        if (!tag || !pointX || note.length < 2) throw badRequest("نقطه و متن حاشیه‌نویسی را وارد کنید");
        const chartKey = `chartAnnotation:${scope}:${tag}:${scope === "motor" ? param : tag}`;
        await runTx(async (d) => {
          const cur = (await d.select().from(settings).where(eq(settings.key, chartKey)).limit(1))[0];
          const list = Array.isArray(cur?.value) ? [...(cur.value as Record<string, unknown>[])] : [];
          list.push({ id: randomUUID().slice(0, 10), pointX, day: pointDay, note, by: shift.label, at: jalaliNow() });
          const trimmed = list.slice(-60);
          await d.insert(settings).values({ key: chartKey, value: trimmed }).onConflictDoUpdate({ target: settings.key, set: { value: trimmed } });
          await logActivity(shiftKey, "حاشیه‌نویسی روی نمودار", `${tag}/${param} (${pointX}): ${note}`, d);
        });
        return Response.json({ ok: true, message: "یادداشت روی نمودار ثبت شد" });
      }

      case "chart.deleteAnnotation": {
        const scope = p.scope === "motor" ? "motor" : "process";
        const tag = str(p.tag, 30);
        const param = str(p.param || p.tag, 30);
        const id = str(p.id, 30);
        if (!tag || !id) throw badRequest("شناسهٔ یادداشت نامعتبر است");
        const chartKey = `chartAnnotation:${scope}:${tag}:${scope === "motor" ? param : tag}`;
        await runTx(async (d) => {
          const cur = (await d.select().from(settings).where(eq(settings.key, chartKey)).limit(1))[0];
          const list = Array.isArray(cur?.value) ? (cur.value as { id?: string }[]).filter((x) => x?.id !== id) : [];
          await d.insert(settings).values({ key: chartKey, value: list }).onConflictDoUpdate({ target: settings.key, set: { value: list } });
          await logActivity(shiftKey, "حذف حاشیه‌نویسی نمودار", `${tag}/${param} (${id})`, d);
        });
        return Response.json({ ok: true, message: "یادداشت نمودار حذف شد" });
      }

      case "note.save": {
        const hasStructuredFields = typeof p.operations === "string" || typeof p.failures === "string" || Array.isArray(p.checks);
        if (p.checks !== undefined && !validInspection(p.checks)) throw badRequest("چک‌لیست نامعتبر است");
        await runTx(async (d) => {
          await d.execute(sql`select pg_advisory_xact_lock(hashtext(${`manual-note:${day}`}))`);
          // «گزارش دستی روز» یک متن مشترک برای همان روز است؛ همهٔ شیفت‌ها همان را می‌بینند
          const existing = (await d.select().from(operatorNotes).where(eq(operatorNotes.day, day)).orderBy(desc(operatorNotes.id)).limit(1))[0];
          // قفل خوش‌بینانه: از overwrite بی‌صدای یادداشت مشترک بین تب‌ها/شیفت‌ها جلوگیری می‌کند.
          if (existing && typeof p.expected !== "string") {
            throw badRequest("نسخهٔ فعلی گزارش ارسال نشده است؛ صفحه را تازه کنید و دوباره ذخیره کنید");
          }
          if (existing && String(p.expected).trim() !== (existing.text ?? "").trim()) {
            throw badRequest("این گزارش در تب یا دستگاه دیگری تغییر کرده است؛ صفحه را تازه کنید و متن خود را دوباره وارد کنید");
          }
          const preservedChecks = existing ? parseManualReport(existing.text ?? "").checks : undefined;
          const raw = hasStructuredFields ? serializeManualReport({ operations: String(p.operations ?? ""), failures: typeof p.failures === "string" ? p.failures : "", checks: validInspection(p.checks) ? p.checks : preservedChecks }) : String(p.text ?? "");
          if (raw.length > 4000) throw badRequest("مجموع متن گزارش و چک‌لیست بیش از حد مجاز است");
          const text = raw.trim();
          if (existing) await d.update(operatorNotes).set({ text, updatedAt: jalaliNow() }).where(eq(operatorNotes.id, existing.id));
          else await d.insert(operatorNotes).values({ day, shiftKey, text, updatedAt: jalaliNow() });
          await logActivity(shiftKey, "ثبت گزارش دستی اپراتور", day, d);
        });
        return Response.json({ ok: true });
      }

      case "repair.status": {
        const reportId = Number(p.reportId);
        if (!Number.isSafeInteger(reportId) || reportId <= 0) throw badRequest("شناسهٔ فرم تعمیرات نامعتبر است");
        if (p.status !== "open" && p.status !== "closed") throw badRequest("وضعیت فرم تعمیرات باید باز یا بسته باشد");
        const nextStatus = p.status as "open" | "closed";
        const updatedAt = jalaliNow();
        let label = "";
        await runTx(async (d) => {
          await d.execute(sql`select pg_advisory_xact_lock(hashtext(${`repair-status:${reportId}`}))`);
          const row = (await d.select().from(reports).where(eq(reports.id, reportId)).limit(1))[0];
          if (!row || row.kind !== "repair_request") throw badRequest("فرم درخواست تعمیرات پیدا نشد");
          const oldPayload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
            ? row.payload as Record<string, unknown>
            : {};
          label = String(oldPayload.label ?? row.title);
          const nextPayload = {
            ...oldPayload,
            status: nextStatus,
            statusUpdatedAt: updatedAt,
            statusUpdatedBy: shift.label,
          };
          await d.update(reports).set({ payload: nextPayload }).where(eq(reports.id, reportId));
          await logActivity(shiftKey, "تغییر وضعیت فرم تعمیرات", `${label} — ${nextStatus === "closed" ? "بسته (انجام شد)" : "باز (انجام نشده)"}`, d);
        });
        await persistReportFileSafely(reportId);
        return Response.json({
          ok: true,
          status: nextStatus,
          message: nextStatus === "closed" ? "فرم تعمیرات به عنوان «انجام شد (بسته)» ثبت شد" : "فرم تعمیرات دوباره به وضعیت «باز» برگشت",
        });
      }

      case "problem.add": {
        const text = str(p.text, 2000);
        if (text.length < 3) throw badRequest("متن گزارش مشکل را کامل‌تر بنویسید");
        await db.insert(problems).values({ at: jalaliNow(), shiftKey, text, internal: false });
        await logActivity(shiftKey, "ثبت گزارش مشکل", text.slice(0, 120));
        return Response.json({ ok: true });
      }

      case "report.visibility": {
        requireAdmin();
        const id = Number(p.id);
        if (!Number.isSafeInteger(id) || id <= 0 || typeof p.hidden !== "boolean") throw badRequest("درخواست گزارش نامعتبر است");
        const reason = str(p.reason, 300);
        if (p.hidden && reason.length < 3) throw badRequest("دلیل حذف از فهرست را وارد کنید");
        const key = `reportHidden:${id}`;
        await runTx(async (d) => {
          const row = (await d.select({ id: reports.id, title: reports.title }).from(reports).where(eq(reports.id, id)).limit(1))[0];
          if (!row) throw badRequest("گزارش پیدا نشد");
          await d.insert(settings).values({ key, value: p.hidden }).onConflictDoUpdate({ target: settings.key, set: { value: p.hidden } });
          await logActivity(shiftKey, p.hidden ? "حذف قابل بازیابی گزارش از فهرست" : "بازگردانی گزارش به فهرست", `${id} — ${row.title} — ${reason}`, d);
        });
        return Response.json({ ok: true, message: p.hidden ? "گزارش از فهرست برداشته شد؛ نسخه و داده‌های اصلی حفظ می‌شوند." : "گزارش به فهرست بازگردانده شد." });
      }

      case "report.create": {
        const kind = str(p.kind, 20);
        if (kind === "repair_request") {
          let request: ReturnType<typeof makeRepairRequest>;
          try { request = makeRepairRequest(p, op.day); }
          catch (error) { throw badRequest(error instanceof Error ? error.message : "فرم درخواست تعمیرات معتبر نیست"); }
          const id = await createReport({ kind, day: request.day, shift, payload: request.payload, title: request.title });
          await logActivity(shiftKey, "ثبت فرم درخواست تعمیرات", request.payload.label);
          return Response.json({ ok: true, id, message: "فرم درخواست تعمیرات ذخیره شد؛ بخش شرح تعمیرات برای تکمیل دستی خالی مانده است." });
        }
        if (kind === "monthly_operations") {
          const month = str(p.month, 7);
          if (!/^\d{4}\/\d{2}$/.test(month) || !isValidJalaliDay(`${month}/01`) || month > op.day.slice(0, 7)) throw badRequest("ماه گزارش معتبر و نه در آینده انتخاب کنید");
          const monthlyFlow = p.monthlyFlow === null || p.monthlyFlow === undefined ? null : Number(p.monthlyFlow);
          if (monthlyFlow !== null && (!Number.isFinite(monthlyFlow) || monthlyFlow < 0)) throw badRequest("جمع دبی ماهانه معتبر نیست");
          const rawPumps = Array.isArray(p.pumpHours) ? p.pumpHours as Record<string, unknown>[] : [];
          const pumpHours = MOTORS.map((motor) => {
            const found = rawPumps.find((item) => item && (item.motorTag === motor.tag || item.pumpTag === motor.pumpTag));
            const hours = found && typeof found.hours === "number" && Number.isFinite(found.hours) && found.hours >= 0 ? found.hours : null;
            const knownDays = found && Number.isInteger(found.knownDays) ? Math.max(0, Math.min(31, Number(found.knownDays))) : 0;
            const monthDays = found && Number.isInteger(found.monthDays) ? Math.max(1, Math.min(31, Number(found.monthDays))) : 0;
            return { pumpTag: motor.pumpTag, motorTag: motor.tag, hours, complete: Boolean(found?.complete) && hours !== null, knownDays, monthDays };
          });
          const rawEquipment = p.equipment && typeof p.equipment === "object" ? p.equipment as Record<string, unknown> : {};
          const manualNumber = (value: unknown, label: string) => {
            if (value === "" || value === null || value === undefined) return null;
            const parsed = Number(value);
            if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000_000) throw badRequest(`عدد ماهانهٔ ${label} معتبر نیست`);
            return parsed;
          };
          const equipmentValues = {
            compressor1: manualNumber(rawEquipment.compressor1, "کمپرسور ۱"),
            compressor2: manualNumber(rawEquipment.compressor2, "کمپرسور ۲"),
            dieselVentilation: manualNumber(rawEquipment.dieselVentilation, "دیزل سولهٔ تهویه"),
            dieselTunnel: manualNumber(rawEquipment.dieselTunnel, "دیزل داخل تونل"),
          };
          const payload = { month, monthlyFlow, pumpHours, equipment: equipmentValues, units: { hours: "ساعت", flow: "m³" }, generatedAt: jalaliNow() };
          const id = await createReport({ kind, day: `${month}/01`, shift, payload, title: `گزارش ماهانهٔ بهره‌برداری — ${month}` });
          await logActivity(shiftKey, "ثبت گزارش ماهانهٔ بهره‌برداری", month);
          return Response.json({ ok: true, id });
        }
        if (kind === "handover") {
          const payload = await buildShiftHandoverPayload(day, shift);
          const id = await createReport({ kind, day, shift, payload, title: `گزارش تحویل شیفت ${shift.label} — ${day}` });
          await logActivity(shiftKey, "ساخت گزارش تحویل شیفت", `${shift.label} — ${day}`);
          return Response.json({ ok: true, id });
        }
        if (kind === "daily" || kind === "aux") {
          const payload = await buildOperationalPayload(kind, day, shift);
          const id = await createReport({ kind, day, shift, payload });
          await logActivity(shiftKey, `ساخت گزارش ${REPORT_KINDS[kind]}`, day);
          return Response.json({ ok: true, id });
        }
        if (kind === "trend") {
          const tScope = p.scope === "motor" ? "motor" : "process";
          const tTag = str(p.tag, 20);
          const tParam = str(p.param || p.tag, 20);
          const tCompare = p.compare === true;
          const { from, to } = normalizeRange(str(p.from), str(p.to), addDaysToDay(op.day, -13), op.day);
          if (tScope === "motor" && !tCompare && !MOTORS.some((m) => m.tag === tTag)) throw badRequest("موتور نامعتبر است");
          const payload = await buildTrendPayload(tScope, tTag, tParam, from, to, tCompare);
          const id = await createReport({ kind, day: to, shift, payload, title: `روند ${payload.label} — ${from} تا ${to}` });
          await logActivity(shiftKey, "ساخت گزارش روند", `${payload.label} — ${from} تا ${to}`);
          return Response.json({ ok: true, id });
        }
        if (kind === "motor_hours") {
          const month = str(p.month, 7) || op.day.slice(0, 7);
          if (!/^\d{4}\/\d{2}$/.test(month) || !isValidJalaliDay(`${month}/01`) || month > op.day.slice(0, 7)) throw badRequest("ماه گزارش معتبر و نه در آینده انتخاب کنید");
          const payload = await buildMotorHoursPayload(month);
          const id = await createReport({ kind, day: `${month}/01`, shift, payload, title: `کارکرد روزانه و ماهانهٔ موتورها — ${month}` });
          await logActivity(shiftKey, "ساخت گزارش کارکرد ماهانهٔ موتورها", month);
          return Response.json({ ok: true, id });
        }
        if (kind === "monthly_totals") {
          const year = Number(p.year ?? op.jy);
          const month = Number(p.month ?? op.jm);
          if (!Number.isInteger(year) || year < 1300 || year > 1500 || !Number.isInteger(month) || month < 1 || month > 12) throw badRequest("سال و ماه معتبر نیست");
          const payload = await buildMonthlyTotalsPayload(year, month);
          const ym = `${year}/${String(month).padStart(2, "0")}`;
          const id = await createReport({ kind, day: `${ym}/01`, shift, payload, title: `توتال ماهانهٔ دبی — ${payload.monthLabel}` });
          await logActivity(shiftKey, "ساخت گزارش توتال ماهانهٔ دبی", ym);
          return Response.json({ ok: true, id });
        }
        if (kind === "registry") {
          const tags = Array.isArray(p.tags) ? p.tags.map((t) => str(t, 40)) : null;
          const category = p.category ? str(p.category, 100) : null;
          const payload = await buildRegistryPayload(tags && tags.length ? tags : null, category);
          const id = await createReport({ kind, day: op.day, shift, payload, title: `لیست تجهیزات${category ? ` — ${category}` : tags?.length ? ` — ${tags.join("، ")}` : " — کامل"} — ${op.day}` });
          await logActivity(shiftKey, "ساخت گزارش لیست تجهیزات", payload.scope);
          return Response.json({ ok: true, id });
        }
        throw badRequest("نوع گزارش نامعتبر است");
      }

      case "report.send": {
        const kind = str(p.kind, 24) || "daily";
        let reportId = Number(p.reportId) || 0;
        if (!reportId) {
          if (kind === "repair_request") {
            let request: ReturnType<typeof makeRepairRequest>;
            try { request = makeRepairRequest(p, op.day); }
            catch (error) { throw badRequest(error instanceof Error ? error.message : "فرم درخواست تعمیرات معتبر نیست"); }
            reportId = await createReport({ kind, day: request.day, shift, payload: request.payload, title: request.title });
          } else if (kind === "monthly_operations") {
            const month = str(p.month, 7);
            if (!/^\d{4}\/\d{2}$/.test(month) || !isValidJalaliDay(`${month}/01`) || month > op.day.slice(0, 7)) throw badRequest("ماه گزارش معتبر و نه در آینده انتخاب کنید");
            const monthlyFlow = p.monthlyFlow === null || p.monthlyFlow === undefined ? null : Number(p.monthlyFlow);
            if (monthlyFlow !== null && (!Number.isFinite(monthlyFlow) || monthlyFlow < 0)) throw badRequest("جمع دبی ماهانه معتبر نیست");
            const rawPumps = Array.isArray(p.pumpHours) ? p.pumpHours as Record<string, unknown>[] : [];
            const pumpHours = MOTORS.map((motor) => {
              const found = rawPumps.find((item) => item && (item.motorTag === motor.tag || item.pumpTag === motor.pumpTag));
              const hours = found && typeof found.hours === "number" && Number.isFinite(found.hours) && found.hours >= 0 ? found.hours : null;
              const knownDays = found && Number.isInteger(found.knownDays) ? Math.max(0, Math.min(31, Number(found.knownDays))) : 0;
              const monthDays = found && Number.isInteger(found.monthDays) ? Math.max(1, Math.min(31, Number(found.monthDays))) : 0;
              return { pumpTag: motor.pumpTag, motorTag: motor.tag, hours, complete: Boolean(found?.complete) && hours !== null, knownDays, monthDays };
            });
            const rawEquipment = p.equipment && typeof p.equipment === "object" ? p.equipment as Record<string, unknown> : {};
            const manualNumber = (value: unknown, label: string) => {
              if (value === "" || value === null || value === undefined) return null;
              const parsed = Number(value);
              if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000_000) throw badRequest(`عدد ماهانهٔ ${label} معتبر نیست`);
              return parsed;
            };
            const equipmentValues = {
              compressor1: manualNumber(rawEquipment.compressor1, "کمپرسور ۱"),
              compressor2: manualNumber(rawEquipment.compressor2, "کمپرسور ۲"),
              dieselVentilation: manualNumber(rawEquipment.dieselVentilation, "دیزل سولهٔ تهویه"),
              dieselTunnel: manualNumber(rawEquipment.dieselTunnel, "دیزل داخل تونل"),
            };
            const payload = { month, monthlyFlow, pumpHours, equipment: equipmentValues, units: { hours: "ساعت", flow: "m³" }, generatedAt: jalaliNow() };
            reportId = await createReport({ kind, day: `${month}/01`, shift, payload, title: `گزارش ماهانهٔ بهره‌برداری — ${month}` });
          } else if (kind === "motor_hours") {
            const month = str(p.month, 7) || op.day.slice(0, 7);
            if (!/^\d{4}\/\d{2}$/.test(month) || !isValidJalaliDay(`${month}/01`) || month > op.day.slice(0, 7)) throw badRequest("ماه گزارش معتبر و نه در آینده انتخاب کنید");
            const payload = await buildMotorHoursPayload(month);
            reportId = await createReport({ kind, day: `${month}/01`, shift, payload, title: `کارکرد روزانه و ماهانهٔ موتورها — ${month}` });
          } else if (kind === "monthly_totals") {
            const year = Number(p.year ?? op.jy);
            const month = Number(p.month ?? op.jm);
            if (!Number.isInteger(year) || year < 1300 || year > 1500 || !Number.isInteger(month) || month < 1 || month > 12) throw badRequest("سال و ماه معتبر نیست");
            const payload = await buildMonthlyTotalsPayload(year, month);
            const ym = `${year}/${String(month).padStart(2, "0")}`;
            reportId = await createReport({ kind, day: `${ym}/01`, shift, payload, title: `توتال ماهانهٔ دبی — ${payload.monthLabel}` });
          } else if (kind === "trend") {
            const tScope = p.scope === "motor" ? "motor" : "process";
            const tTag = str(p.tag, 20);
            const tParam = str(p.param || p.tag, 20);
            const tCompare = p.compare === true;
            const { from, to } = normalizeRange(str(p.from), str(p.to), addDaysToDay(op.day, -13), op.day);
            if (tScope === "motor" && !tCompare && !MOTORS.some((m) => m.tag === tTag)) throw badRequest("موتور نامعتبر است");
            const payload = await buildTrendPayload(tScope, tTag, tParam, from, to, tCompare);
            reportId = await createReport({ kind, day: to, shift, payload, title: `روند ${payload.label} — ${from} تا ${to}` });
          } else if (kind === "registry") {
            const tags = Array.isArray(p.tags) ? p.tags.map((t) => str(t, 40)) : null;
            const category = p.category ? str(p.category, 100) : null;
            const payload = await buildRegistryPayload(tags && tags.length ? tags : null, category);
            reportId = await createReport({ kind, day: op.day, shift, payload, title: `لیست تجهیزات${category ? ` — ${category}` : tags?.length ? ` — ${tags.join("، ")}` : " — کامل"} — ${op.day}` });
          } else if (kind === "handover") {
            const payload = await buildShiftHandoverPayload(day, shift);
            reportId = await createReport({ kind, day, shift, payload, title: `گزارش تحویل شیفت ${shift.label} — ${day}` });
          } else {
            const payload = await buildOperationalPayload(kind === "aux" ? "aux" : "daily", day, shift);
            reportId = await createReport({ kind: kind === "aux" ? "aux" : "daily", day, shift, payload });
          }
        }
        if (await isReportHidden(reportId)) throw badRequest("این گزارش از فهرست حذف شده است؛ ابتدا آن را بازگردانید");
        const result = await trySend(reportId, "daily", shiftKey);
        await logActivity(shiftKey, "ارسال گزارش به کانال", `گزارش ${reportId} — ${result.sent ? "ارسال شد" : "در صف"}`);
        return Response.json({ ok: true, id: reportId, message: result.message });
      }

      case "queue.retry": {
        requireAdmin();
        const result = await processPendingReports({ force: true });
        return Response.json({ ok: true, message: `${result.sent} مورد ارسال شد؛ ${result.attempted} تلاش انجام شد` });
      }

      case "queue.cancel": {
        requireAdmin();
        await db.update(sendQueue).set({ status: "canceled" }).where(eq(sendQueue.id, Number(p.id)));
        await logActivity(shiftKey, "لغو آیتم صف ارسال", String(p.id));
        return Response.json({ ok: true });
      }

      case "admin.channel": {
        requireAdmin();
        const key = str(p.key, 20);
        if (key !== "daily") throw badRequest("کلید کانال نامعتبر است");
        const clearToken = p.clearToken === true;
        const existing = (await db.select().from(channels).where(eq(channels.key, "daily")).limit(1))[0];
        const provider =
          p.provider === "bale"
            ? "bale"
            : p.provider === "eitaa"
              ? "eitaa"
              : clearToken && existing
                ? existing.provider === "bale"
                  ? "bale"
                  : "eitaa"
                : "";
        if (!provider) throw badRequest("پیام‌رسان باید بله یا ایتا باشد");
        const token = str(p.token, 300);
        const chatId = str(p.chatId, 100);
        const setupRow = (await db.select().from(settings).where(eq(settings.key, "eitaaSetupRequired")).limit(1))[0];
        const setupRequired = setupRow?.value === true;
        const providerChanged = Boolean(existing && existing.provider !== provider);
        if ((setupRequired || providerChanged) && (!token || !chatId)) throw badRequest("برای راه‌اندازی یا تغییر پیام‌رسان، توکن ربات و chat_id همان پیام‌رسان را وارد کنید");
        const finalToken = clearToken ? "" : providerChanged || setupRequired ? token : token || existing?.token || "";
        const finalChatId = providerChanged || setupRequired ? chatId : chatId || existing?.chatId || "";
        const enabled = !clearToken && p.enabled === true;
        if (enabled && (!finalToken || !finalChatId)) throw badRequest("برای فعال‌کردن کانال، توکن و chat_id لازم است");
        await db.update(channels).set({ provider, chatId: finalChatId, token: finalToken, enabled }).where(eq(channels.key, "daily"));
        if (setupRequired) await db.delete(settings).where(eq(settings.key, "eitaaSetupRequired"));
        if (enabled) await db.update(sendQueue).set({ nextAttemptAt: "" }).where(and(eq(sendQueue.status, "pending"), eq(sendQueue.channelKey, "daily")));
        await logActivity(shiftKey, "ویرایش کانال ارسال", `${key} — ${provider}`);
        return Response.json({ ok: true });
      }

      case "channel.test": {
        requireAdmin();
        const key = str(p.key, 20);
        if (key !== "daily") throw badRequest("کلید کانال نامعتبر است");
        const ch = (await db.select().from(channels).where(eq(channels.key, "daily")).limit(1))[0];
        if (!ch?.enabled) throw badRequest("کانال فعال نیست؛ ابتدا آن را فعال و ذخیره کنید");
        if (!ch.token || !ch.chatId) throw badRequest("توکن یا شناسه کانال خالی است؛ ابتدا ذخیره کنید");
        try {
          await sendBotText({ provider: ch.provider === "bale" ? "bale" : "eitaa", token: ch.token, chatId: ch.chatId, text: `✅ اتصال سالم است\nزمان: ${jalaliNow()}\nسامانه پایش ایستگاه پمپاژ زیرزمینی — تونل انتقال آب گلاب` });
        } catch (error) {
          throw new AppError(`ارسال تستی ناموفق بود (${error instanceof Error ? error.message : "خطای شبکه"})`, 502, "upstream_error");
        }
        await logActivity(shiftKey, "تست اتصال کانال ارسال", key);
        return Response.json({ ok: true, message: "پیام تستی ارسال شد؛ کانال را بررسی کنید" });
      }

      case "channel.sendReport": {
        requireAdmin();
        const ch = (await db.select().from(channels).where(eq(channels.key, "daily")).limit(1))[0];
        if (!ch?.enabled) throw badRequest("کانال گزارش روزانه فعال نیست؛ ابتدا آن را فعال و ذخیره کنید");
        if (!ch.token || !ch.chatId) throw badRequest("توکن یا شناسه کانال گزارش روزانه خالی است؛ ابتدا ذخیره کنید");
        const candidates = await db.select().from(reports).where(eq(reports.kind, "daily")).orderBy(desc(reports.id)).limit(300);
        let latest: (typeof candidates)[number] | undefined;
        for (const candidate of candidates) {
          if (!(await isReportHidden(candidate.id))) { latest = candidate; break; }
        }
        if (!latest) throw badRequest("گزارش روزانهٔ قابل ارسال در ۳۰۰ گزارش اخیر پیدا نشد");
        const result = await trySend(latest.id, "daily", shiftKey);
        await logActivity(shiftKey, "ارسال گزارش روزانه به کانال", `${latest.title} (${latest.day}) — ${result.sent ? "ارسال شد" : "در صف"}`);
        return Response.json({ ok: true, message: result.message });
      }

      case "admin.settings": {
        requireAdmin();
        const incoming = (p.settings ?? {}) as Partial<Record<keyof Settings, unknown>>;
        const clean: Partial<Settings> = {};
        for (const key of ["serviceInterval", "meggerIntervalMonths", "vibWarn", "vibCrit", "windingWarn", "windingCrit", "bearingWarn", "bearingCrit", "currentWarn", "currentCrit"] as const) {
          if (incoming[key] !== undefined) {
            if (key === "meggerIntervalMonths") clean.meggerIntervalMonths = num(incoming[key]) as 6 | 12;
            else clean[key] = num(incoming[key]);
          }
        }
        if (clean.serviceInterval !== undefined && clean.serviceInterval < 100) throw badRequest("بازه سرویس باید حداقل ۱۰۰ ساعت باشد");
        if (clean.meggerIntervalMonths !== undefined && clean.meggerIntervalMonths !== 6 && clean.meggerIntervalMonths !== 12) throw badRequest("دوره تست مگر باید ۶ یا ۱۲ ماه باشد");
        // Peer addresses/fingerprints are per-node surface settings: a settings
        // action replayed from the peer (sync/<id>) must never overwrite this
        // node's own configured peer address.
        const isSyncReplay = idemRaw.startsWith("sync/");
        for (const key of ["system1Address", "system2Address"] as const) {
          if (isSyncReplay) continue;
          if (incoming[key] === undefined) continue;
          const value = typeof incoming[key] === "string" ? incoming[key].trim().slice(0, 100) : "";
          if (value && !parseConfiguredPeerAddress(value)) throw badRequest(`نشانی ${key === "system1Address" ? "سیستم اصلی" : "سیستم دوم"} باید IP خصوصی معتبر یا HTTPS://IP:PORT باشد`);
          clean[key] = value;
        }
        if (!isSyncReplay && typeof incoming.peerAutoUpdate === "boolean") {
          clean.peerAutoUpdate = incoming.peerAutoUpdate;
        }
        if ((clean.system1Address !== undefined && !clean.system1Address) || (clean.system2Address !== undefined && !clean.system2Address)) {
          const cur = await getAllSettings();
          const nextS1 = clean.system1Address ?? cur.system1Address;
          const nextS2 = clean.system2Address ?? cur.system2Address;
          if (!nextS1 && !nextS2) clean.peerTlsFingerprint = "";
        }
        if (clean.vibWarn !== undefined && clean.vibCrit !== undefined && clean.vibWarn >= clean.vibCrit) throw badRequest("حد هشدار لرزش باید کمتر از حد بحرانی باشد");
        await saveSettings(clean);
        await logActivity(shiftKey, "ویرایش تنظیمات/ست‌پوینت", JSON.stringify(clean));
        return Response.json({ ok: true });
      }

      case "admin.setpoints": {
        requireAdmin();
        const tag = str(p.tag, 20);
        if (!PROCESS_PARAMS.some((x) => x.tag === tag)) throw badRequest("پارامتر نامعتبر است");
        const existing = (await db.select().from(settings).where(eq(settings.key, "processSetpoints")).limit(1))[0];
        const current = (existing?.value ?? {}) as Record<string, Record<string, number | null>>;
        const patch: Record<string, number | null> = {};
        for (const key of ["warnMin", "warnMax", "critMin", "critMax"] as const) patch[key] = optNum(p[key]);
        if (tag === "PIT-003" || tag === "PIT-004") {
          for (const value of Object.values(patch)) if (value !== null) inRange(value, [0, 30], "ست‌پوینت سرچ تانک", "bar");
          const { warnMin, warnMax, critMin, critMax } = patch;
          if ((warnMin !== null && warnMax !== null && warnMin > warnMax) ||
              (critMin !== null && critMax !== null && critMin > critMax) ||
              (critMin !== null && warnMin !== null && critMin > warnMin) ||
              (critMax !== null && warnMax !== null && critMax < warnMax)) {
            throw badRequest("ترتیب حدود باید بحرانی پایین، هشدار پایین، هشدار بالا، بحرانی بالا باشد");
          }
        }
        current[tag] = { ...(current[tag] ?? {}), ...patch };
        await saveSettings({ processSetpoints: current } as unknown as Partial<Settings>);
        await logActivity(shiftKey, "ویرایش ست‌پوینت پارامتر", `${tag}: ${JSON.stringify(patch)}`);
        return Response.json({ ok: true });
      }

      case "admin.pin": {
        requireAdmin();
        const key = str(p.key, 10);
        const pin = str(p.pin, 10);
        if (!["A", "B", "C", "admin"].includes(key)) throw badRequest("شیفت نامعتبر است");
        if (!/^\d{4}$/.test(pin)) throw badRequest("PIN باید دقیقاً چهار رقم باشد");
        await db.update(shifts).set({ pin: hashPin(pin) }).where(eq(shifts.key, key));
        await logActivity(shiftKey, "تغییر PIN شیفت", key);
        return Response.json({ ok: true });
      }

      case "admin.members": {
        requireAdmin();
        const key = str(p.key, 10);
        const members = Array.isArray(p.members) ? p.members.map((m) => str(m, 80)).filter(Boolean).slice(0, 4) : [];
        if (!members.length) throw badRequest("حداقل یک نام لازم است");
        await db.update(shifts).set({ members }).where(eq(shifts.key, key));
        await logActivity(shiftKey, "ویرایش اعضای شیفت", `${key}: ${members.join(" و ")}`);
        return Response.json({ ok: true });
      }

      case "admin.shift": {
        requireAdmin();
        const key = p.key === null || p.key === "" || p.key === "auto" ? "" : str(p.key, 5);
        if (key && !["A", "B", "C"].includes(key)) throw badRequest("شیفت نامعتبر است");
        await saveSettings({ shiftOverride: key });
        await logActivity(shiftKey, "تنظیم شیفت فعال", key || "چرخش خودکار");
        return Response.json({ ok: true });
      }

      case "backup.create": {
        requireAdmin();
        const inner = await createInternalBackup("بک‌آپ دستی");
        let file: Awaited<ReturnType<typeof writeFileBackup>> | null = null;
        let bundle: Awaited<ReturnType<typeof writeBackupBundle>> | null = null;
        let fileError = "";
        let bundleError = "";
        try {
          file = await writeFileBackup("بک‌آپ دستی ادمین");
        } catch (error) {
          fileError = error instanceof Error ? error.message : "خطای نامشخص";
          await saveSettings({ lastFileBackupError: "ساخت یا تأیید بک‌آپ فایلی ناموفق بود" } as never).catch(() => {});
          await logActivity(shiftKey, "خطا در بک‌آپ فایلی", fileError).catch(() => {});
        }
        try {
          // The JSON snapshot omits cold-history tables. A manual backup also
          // writes the full recovery bundle with every operational + archive table.
          bundle = await writeBackupBundle();
        } catch (error) {
          bundleError = error instanceof Error ? error.message : "خطای نامشخص";
          await logActivity(shiftKey, "خطا در بستهٔ کامل بک‌آپ", bundleError).catch(() => {});
        }
        await logActivity(shiftKey, "ساخت بک‌آپ داده‌ها", `${inner.id ?? "-"} — ${((inner.sizeBytes ?? 0) / 1024).toFixed(1)} KB${file ? ` — JSON: ${file.file}` : " — JSON ساخته نشد"}${bundle ? ` — بستهٔ کامل: ${bundle.name}` : " — بستهٔ کامل ساخته نشد"}`).catch(() => {});
        const warnings: string[] = [];
        if (!file) warnings.push(`JSON فایلی ساخته یا تأیید نشد: ${fileError || "خطای نامشخص"}`);
        else if (!file.zip) warnings.push(`ZIP سادهٔ JSON ساخته نشد: ${file.zipError || "خطای نامشخص"}`);
        if (!bundle) warnings.push(`بستهٔ کامل (شامل آرشیو و همهٔ جدول‌ها) ساخته نشد: ${bundleError || "خطای نامشخص"}`);
        else if (!bundle.complete || bundle.warnings.length) warnings.push(`بستهٔ کامل ساخته شد اما فایل همراهی مفقود است: ${bundle.warnings.join(" | ")}`);
        if (file && !file.metadataSaved) warnings.push("فایل‌ها ساخته شدند اما ثبت زمان آخرین بک‌آپ ناموفق بود.");
        const warning = warnings.join(" ");
        const message = warning || `بک‌آپ کامل ساخته شد: ${Object.keys(bundle?.tableCounts ?? {}).length} جدول، ${bundle?.rows ?? 0} ردیف، ${bundle?.assets ?? 0} فایل همراه؛ علاوه بر JSON، تاریخچه و بایگانی هم در بستهٔ کامل قرار دارد.`;
        return Response.json({ ok: true, id: inner.id, file: file?.file ?? null, zip: file?.zip ?? null, bundle: bundle?.name ?? null, bundleRows: bundle?.rows ?? 0, bundleTables: bundle?.tableCounts ?? {}, bundleAssets: bundle?.assets ?? 0, bundleComplete: bundle?.complete ?? false, fileVerified: Boolean(file), zipVerified: Boolean(file?.zip), metadataSaved: file?.metadataSaved ?? false, warning, message });
      }

      case "backup.restore": {
        requireAdmin();
        return Response.json({ ok: false, error: "این روش قدیمی بازیابی به دلیل محدودیت ایمنی غیرفعال است. برای JSON از انتخاب و آزمون فایل استفاده کنید؛ بازیابی بستهٔ آرشیودار فعلاً پشتیبانی نمی‌شود." }, { status: 409 });
      }

      case "backup.verify": {
        requireAdmin();
        const result = await verifyFileBackup(str(p.file, 200));
        return Response.json({
          ok: result.checksumOk,
          ...result,
          ...(result.checksumOk ? {} : { error: result.checksumPresent ? "چک‌سام با فایل نمی‌خواند" : "فایل .sha256 ندارد" }),
        }, { status: result.checksumOk ? 200 : 422 });
      }

      case "backup.files": {
        requireAdmin();
        const files = await listFileBackups();
        return Response.json({ ok: true, files, storage: storagePaths() });
      }

      case "backup.delete": {
        requireAdmin();
        const file = str(p.file, 512);
        if (!file || p.confirm !== file) throw badRequest("برای حذف بک‌آپ، نام دقیق فایل را دوباره تأیید کنید");
        const files = await listFileBackups();
        if (!files.some((item) => item.file === file)) throw badRequest("فایل بک‌آپ در فهرست موجود نیست؛ فهرست را تازه کنید");
        if (files.length <= 1) throw badRequest("حذف شدنی نیست: دست‌کم یک بک‌آپ باید روی سیستم باقی بماند");
        const removed = await deleteFileBackup(file);
        await logActivity(shiftKey, "حذف فایل بک‌آپ با تأیید مدیر", `${file} — ${removed.bytes} بایت`);
        return Response.json({ ok: true, message: `بک‌آپ ${file} و فایل چک‌سام آن حذف شد.`, file });
      }

      case "backup.bundle.create": {
        requireAdmin();
        const bundle = await writeBackupBundle();
        await logActivity(shiftKey, "ساخت بستهٔ بازیابی", `${bundle.name} — ${(bundle.bytes / 1024 / 1024).toFixed(2)} MB`);
        const message = bundle.complete
          ? `بستهٔ بازیابی ساخته شد (${(bundle.bytes / 1024 / 1024).toFixed(2)} MB)${bundle.warnings.length ? `؛ ${bundle.warnings.length} هشدار فایل سرد` : ""}`
          : `بسته ساخته شد اما کامل نیست؛ ${bundle.warnings.length} فایل کاتالوگ/آرشیو نیاز به بررسی دارد`;
        return Response.json({ ok: true, ...bundle, message });
      }

      case "backup.bundle.files": {
        requireAdmin();
        const bundles = await listBackupBundles();
        return Response.json({ ok: true, bundles });
      }

      case "backup.bundle.verify": {
        requireAdmin();
        const result = await verifyBackupBundle(str(p.name, 160));
        return Response.json({ ok: true, ...result });
      }

      case "backup.bundle.restore": {
        requireAdmin();
        if (p.confirm !== "RESTORE_FULL_BUNDLE") throw badRequest("تأیید صریح بازیابی بستهٔ کامل لازم است");
        if (bundleRestoreBusy) throw badRequest("بازیابی دیگری در حال انجام است؛ تا پایان آن صبر کنید");
        const currentSession = await getSessionId();
        const activeSessions = await db.select({ id: sessionsTable.id, expiresAt: sessionsTable.expiresAt, revokedAt: sessionsTable.revokedAt }).from(sessionsTable);
        const otherSessions = activeSessions.filter((session) => session.id !== currentSession && session.revokedAt === 0 && session.expiresAt > Date.now());
        if (otherSessions.length) throw badRequest("برای جلوگیری از ثبت هم‌زمان، همهٔ کاربران دیگر باید از برنامه خارج شوند؛ سپس فهرست نشست‌ها را بازخوانی کنید");
        bundleRestoreBusy = true;
        try {
          const restored = await restoreBackupBundle(str(p.name, 160));
          await logActivity(shiftKey, "بازیابی بستهٔ کامل", `${restored.name} — ${restored.rows} ردیف`).catch(() => {});
          return Response.json({ ok: true, ...restored, message: `بازیابی کامل شد؛ ${restored.rows} ردیف از بستهٔ ${restored.name} جایگزین شد. نسخهٔ ایمنی مقصد: ${restored.safetyBundle}.` });
        } finally { bundleRestoreBusy = false; }
      }

      case "admin.logout_all": {
        requireAdmin();
        const key = str(p.key, 10) || "all";
        await revokeSessions(key);
        await logActivity(shiftKey, "ابطال نشست‌ها", key === "all" ? "همهٔ دستگاه‌ها" : `شیفت ${key}`);
        return Response.json({ ok: true, message: key === "all" ? "همهٔ نشست‌ها باطل شدند؛ ورود دوباره لازم است" : `نشست‌های شیفت ${key} باطل شدند` });
      }

      case "admin.unlock": {
        requireAdmin();
        const target = str(p.key, 10) || "all";
        if (!["A", "B", "C", "admin", "all"].includes(target)) throw badRequest("شیفت نامعتبر است");
        const cleared = await clearLoginLock(target);
        await logSecurityEvent("lock_cleared", target, "admin", "رفع قفل ورود توسط ادمین");
        await logActivity(shiftKey, "رفع قفل ورود", `${target} — ${cleared} قفل`);
        return Response.json({ ok: true, cleared, message: cleared ? `قفل ورود ${target === "all" ? "همهٔ شیفت‌ها" : `شیفت ${target}`} برداشته شد` : "قفلی برای این شیفت ثبت نشده بود" });
      }

      case "session.list": {
        const includeRevoked = p.all === true;
        const rows = isAdmin && p.shifts === true ? await listSessions({ includeRevoked }) : await listSessions({ shiftKey, includeRevoked });
        const current = await getSessionId();
        return Response.json({
          ok: true,
          current: current ? current.slice(0, 8) : null,
          sessions: rows.map((r) => ({ ...r, current: r.id === current, agent: r.agent.slice(0, 60) })),
        });
      }

      case "session.revoke": {
        const id = str(p.id, 64);
        const row = (await db.select().from(sessionsTable).where(eq(sessionsTable.id, id)).limit(1))[0];
        if (!row) throw badRequest("نشست پیدا نشد");
        if (!isAdmin && row.shiftKey !== shiftKey) throw forbidden("دسترسی لازم است");
        await revokeSession(id, isAdmin ? "ابطال توسط ادمین" : "ابطال توسط کاربر");
        await logActivity(shiftKey, "ابطال نشست", `${row.shiftKey} — ${row.ip}`);
        return Response.json({ ok: true, message: "آن دستگاه از سامانه خارج شد" });
      }

      case "session.revoke_others": {
        const current = await getSessionId();
        const requested = str(p.key, 10);
        const target = isAdmin && requested ? requested : shiftKey;
        if (!["A", "B", "C", "admin", "all"].includes(target)) throw badRequest("شیفت نامعتبر است");
        if (target === "all" && (!isAdmin || p.confirmAll !== true)) throw forbidden("برای خروج از همهٔ شیفت‌ها تأیید صریح ادمین لازم است");
        const count = await revokeAllSessions(target, "خروج از سایر دستگاه‌ها", current ?? undefined);
        await logActivity(shiftKey, "خروج از سایر دستگاه‌ها", `${target} — ${count} نشست`);
        return Response.json({ ok: true, count, message: count ? `${count} نشست بسته شد` : "نشست دیگری فعال نبود" });
      }

      case "audit.verify": {
        requireAdmin();
        const report = await verifyActivityChain(Math.min(20000, Math.max(10, Number(p.limit) || 5000)));
        return Response.json({ ...report, ok: true });
      }

      case "data.stats": {
        requireAdmin();
        const stats = await archiveStats();
        const counts = await db.execute<{ motor: number; process: number; sessions: number; events: number; audits: number }>(sql`
          select (select count(*)::int from motor_readings) as motor,
                 (select count(*)::int from process_readings) as process,
                 (select count(*)::int from sessions) as sessions,
                 (select count(*)::int from app_events) as events,
                 (select count(*)::int from activity) as audits`);
        return Response.json({ ok: true, archive: stats, counts: counts.rows[0] ?? null });
      }

      case "data.archive": {
        requireAdmin();
        const years = Math.min(20, Math.max(1, Number(p.years) || 3));
        const result = await archiveOlderThan(years, shiftKey);
        await pruneArchives().catch(() => 0);
        await logActivity(shiftKey, "بایگانی داده قدیمی", `قدیمی‌تر از ${years} سال (${result.cutoffDay}) — ${result.motorRows + result.processRows} ردیف — پیرایش نسخه‌های قدیمی غیرفعال است (نگه‌داری نامحدود)`);
        return Response.json({ ok: true, ...result, message: `${result.motorRows + result.processRows} ردیف بایگانی شد` });
      }

      case "data.optimize": {
        requireAdmin();
        const tables = ["motor_readings", "process_readings", "alerts", "activity", "value_audits", "send_queue", "security_events", "app_events", "problems", "motors", "equipment"];
        for (const t of tables) {
          try {
            await db.execute(sql.raw(`vacuum (analyze) "${t}"`));
          } catch (error) {
            await recordEvent({ level: "warn", source: "maintenance", message: `vacuum ${t} ناموفق بود`, detail: error });
          }
        }
        const removed = await cleanupSessions().catch(() => 0);
        await db
          .delete(idempotencyKeys)
          .where(sql`${idempotencyKeys.createdAt} < ${Date.now() - 24 * 60 * 60 * 1000} AND ${idempotencyKeys.key} NOT LIKE '%:sync/%'`)
          .catch(() => undefined);
        await logActivity(shiftKey, "بهینه‌سازی دیتابیس", `vacuum analyze — ${removed} نشست کهنه پاک شد`);
        return Response.json({ ok: true, message: `بهینه‌سازی انجام شد؛ ${removed} نشست کهنه پاک شد` });
      }

      case "equipment.trash": {
        requireAdmin();
        const rows = await db.select().from(equipment).where(sql`${equipment.deletedAt} <> ''`).orderBy(desc(equipment.id)).limit(100);
        return Response.json({ ok: true, items: rows.map((r) => ({ id: r.id, tag: r.tag, name: r.name, category: r.category, deletedAt: r.deletedAt })) });
      }

      case "equipment.restore": {
        requireAdmin();
        const id = Number(p.id);
        const row = (await db.select().from(equipment).where(eq(equipment.id, id)).limit(1))[0];
        if (!row) throw badRequest("تجهیز پیدا نشد");
        await db.update(equipment).set({ deletedAt: "", updatedAt: jalaliNow() }).where(eq(equipment.id, id));
        await logActivity(shiftKey, "بازگرداندن تجهیز از سطل بازیافت", row.tag);
        return Response.json({ ok: true, message: `${row.tag} به فهرست برگشت` });
      }

      case "events.list": {
        requireAdmin();
        const rows = await db.select().from(appEvents).orderBy(desc(appEvents.id)).limit(100);
        return Response.json({ ok: true, events: rows });
      }

      case "backup.restore_file": {
        requireAdmin();
        return Response.json({ ok: false, error: "این روش قدیمی بازیابی به دلیل محدودیت ایمنی غیرفعال است. برای JSON از انتخاب و آزمون فایل استفاده کنید؛ بازیابی بستهٔ آرشیودار فعلاً پشتیبانی نمی‌شود." }, { status: 409 });
      }

      case "totp.status": {
        const target = isAdmin && p.key ? str(p.key, 10) : shiftKey;
        const row = (await db.select().from(shifts).where(eq(shifts.key, target)).limit(1))[0];
        if (!row) throw badRequest("شیفت پیدا نشد");
        return Response.json({
          ok: true,
          key: target,
          enabled: row.totpEnabled,
          enabledAt: row.totpEnabledAt,
          backupCodes: (row.totpBackupCodes ?? []).length,
          pending: Boolean(row.totpPending),
        });
      }

      case "totp.begin": {
        // فقط برای شیفت خودِ کاربر (یا ادمین به‌جای شیفت دیگر)
        const target = isAdmin && p.key ? str(p.key, 10) : shiftKey;
        const secret = generateTotpSecret();
        const updated = await db.update(shifts).set({ totpPending: secret }).where(eq(shifts.key, target)).returning({ key: shifts.key });
        if (!updated.length) throw badRequest("شیفت پیدا نشد");
        const url = otpauthUrl({ issuer: "Pumpstation Golab", account: `${target} — ایستگاه پمپاژ گلاب`, secret });
        await logActivity(shiftKey, "شروع ثبت ورود دوعاملی", `شیفت ${target}`);
        return Response.json({
          ok: true,
          key: target,
          secret,
          otpauth: url,
          message: "راز ساخته شد؛ آن را در برنامهٔ Authenticator ثبت و کد ۶ رقمی را تأیید کنید",
        });
      }

      case "totp.enable": {
        const target = isAdmin && p.key ? str(p.key, 10) : shiftKey;
        const row = (await db.select().from(shifts).where(eq(shifts.key, target)).limit(1))[0];
        if (!row) throw badRequest("شیفت پیدا نشد");
        if (!row.totpPending) throw badRequest("ابتدا مرحلهٔ «ساخت راز» را انجام دهید");
        if (!verifyTotp(row.totpPending, str(p.code, 10))) {
          throw badRequest("کد وارد‌شده معتبر نیست؛ ساعت گوشی و کد ۶ رقمی را بررسی کنید");
        }
        const codes = Array.from({ length: 10 }, () => generateBackupCode());
        await db
          .update(shifts)
          .set({
            totpSecret: row.totpPending,
            totpPending: "",
            totpEnabled: true,
            totpEnabledAt: jalaliNow(),
            totpBackupCodes: codes.map((c) => hashPin(normalizeBackupCode(c))),
          })
          .where(eq(shifts.key, target));
        await logActivity(shiftKey, "فعال‌سازی ورود دوعاملی", `شیفت ${target} — ۱۰ کد پشتیبان صادر شد`);
        await logSecurityEvent("totp_enabled", target, "local", "ورود دوعاملی فعال شد");
        return Response.json({
          ok: true,
          backupCodes: codes,
          message: "ورود دوعاملی فعال شد. کدهای پشتیبان را همین حالا یادداشت کنید؛ دیگر نمایش داده نمی‌شوند.",
        });
      }

      case "totp.disable": {
        const target = isAdmin && p.key ? str(p.key, 10) : shiftKey;
        const row = (await db.select().from(shifts).where(eq(shifts.key, target)).limit(1))[0];
        if (!row) throw badRequest("شیفت پیدا نشد");
        // تأیید هویت دوباره: کاربر عادی با PIN همان شیفت، ادمین با PIN خودش (برای نجات گوشی گم‌شده)
        const authRow = isAdmin ? (await db.select().from(shifts).where(eq(shifts.key, shiftKey)).limit(1))[0] : row;
        if (!authRow || !verifyPin(str(p.pin, 10).trim(), authRow.pin)) {
          throw badRequest(isAdmin && target !== shiftKey ? "برای این کار PIN حساب ادمین را وارد کنید" : "PIN نادرست است");
        }
        await db
          .update(shifts)
          .set({ totpEnabled: false, totpSecret: "", totpPending: "", totpBackupCodes: [], totpEnabledAt: "" })
          .where(eq(shifts.key, target));
        await logActivity(shiftKey, "غیرفعال‌سازی ورود دوعاملی", `شیفت ${target}`);
        await logSecurityEvent("totp_disabled", target, "local", "ورود دوعاملی غیرفعال شد");
        return Response.json({ ok: true, message: "ورود دوعاملی غیرفعال شد" });
      }

      case "totp.codes": {
        const target = isAdmin && p.key ? str(p.key, 10) : shiftKey;
        const row = (await db.select().from(shifts).where(eq(shifts.key, target)).limit(1))[0];
        if (!row) throw badRequest("شیفت پیدا نشد");
        if (!row.totpEnabled) throw badRequest("ورود دوعاملی برای این شیفت فعال نیست");
        const authRow2 = isAdmin ? (await db.select().from(shifts).where(eq(shifts.key, shiftKey)).limit(1))[0] : row;
        if (!authRow2 || !verifyPin(str(p.pin, 10).trim(), authRow2.pin)) throw badRequest("PIN نادرست است");
        const codes = Array.from({ length: 10 }, () => generateBackupCode());
        await db.update(shifts).set({ totpBackupCodes: codes.map((c) => hashPin(normalizeBackupCode(c))) }).where(eq(shifts.key, target));
        await logActivity(shiftKey, "صدور مجدد کدهای پشتیبان", `شیفت ${target}`);
        return Response.json({ ok: true, backupCodes: codes, message: "کدهای پشتیبان قبلی باطل و ۱۰ کد تازه صادر شد" });
      }

      case "mirror.status": {
        if (!isAdmin) throw forbidden("برای دیدن وضعیت آینه، دسترسی مدیریت لازم است");
        const st = await mirrorStatus();
        return Response.json({ ...st });
      }

      case "mirror.now": {
        if (!isAdmin) throw forbidden("برای کپی به آینه، دسترسی مدیریت لازم است");
        const result = await mirrorLatest({ fresh: true, actor: `${user.label} (${shiftKey})` });
        await logActivity(shiftKey, "کپی بک‌آپ به آینه", result.ok ? `فایل ${result.file}` : `ناموفق: ${result.error}`);
        if (!result.ok) return Response.json({ ok: false, error: `کپی به آینه ناموفق بود: ${result.error}` }, { status: 500 });
        return Response.json({ ...result, message: `نسخهٔ ${result.file} روی آینه کپی و با هش تأیید شد` });
      }

      default:
        return Response.json({ ok: false, error: "عملیات ناشناخته" }, { status: 400 });
      }
    })();

    if (idemKey && response.ok) {
      try {
        const parsed = JSON.parse(await response.clone().text()) as unknown;
        await db
          .insert(idempotencyKeys)
          .values({ key: idemKey, shiftKey, action, createdAt: Date.now(), response: parsed })
          .onConflictDoNothing();
        // کلیدهای sync نگه داشته می‌شوند تا retry آفلاین چندروزه هم idempotent بماند.
        await db
          .delete(idempotencyKeys)
          .where(sql`${idempotencyKeys.createdAt} < ${Date.now() - 24 * 60 * 60 * 1000} AND ${idempotencyKeys.key} NOT LIKE '%:sync/%'`)
          .catch(() => undefined);
      } catch {
        /* ثبت کلید نباید پاسخ موفق را خراب کند */
      }
    }

    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "خطای نامشخص";
    try {
      await db.insert(problems).values({ at: jalaliNow(), shiftKey, text: `[سیستمی] ${action}: ${message}`, internal: true });
    } catch {
      /* ثبت خطای فنی نباید عملیات اصلی را متوقف کند */
    }
    return errorResponse(error, {
      source: "api/actions",
      path: "/api/actions",
      requestId: request.headers.get("x-request-id") ?? undefined,
      shiftKey,
    });
  }
}

export async function POST(request: Request) {
  const key = (request.headers.get("idempotency-key") ?? "").trim().slice(0, 80);
  const operation = () => withIdempotencyLock(key, () => handlePost(request));
  // Bidirectional sync: on BOTH roles the exclusive mirror pull must wait
  // for in-flight local writes (and vice versa), so actions are always gated.
  return withSyncActionGate(operation);
}
