import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  alerts,
  equipment,
  dailyTotals,
  motors,
  motorStateLogs,
  equipmentReports,
  operatorNotes,
  reports,
  motorServices,
  meggerTests,
  oilChanges,
  pmRecords,
  motorReadingsAll,
  processReadingsAll,
  settings,
} from "@/db/schema";
import { getProcessThresholds, thresholdSeverity } from "@/lib/state";
import { addDaysToDay, INTERVALS, LEGACY_INTERVALS, PERSIAN_MONTHS, jalaliNow, monthDaysOf, operationalDay, pad, parseStoredInstant, storedIntervalForCurrent } from "@/lib/jalali";
import { persistReportFolder } from "@/lib/report-files";
import { MOTORS, MOTOR_PARAMS, PROCESS_PARAMS, STATUS_FA } from "@/lib/domain";
import { parseManualReport } from "@/lib/manual-report";
import { computeMonthlyMotorHours, motorLifetimeHours, resolveMotorAnchor, type MotorHourLog } from "@/lib/motor-hours";
import { motorStateAtDayEnd } from "@/lib/motor-history";
import { sampleTrendPoints } from "@/lib/trend-sampling";
import { mergeOperatorAndWinccTrendPoints, type WinccHourlyDayMap, type WinccHourlyEntry } from "@/lib/wincc-hourly";

async function loadWinccHourlyRange(fromDay: string, toDay: string, targetId: string): Promise<Array<{
  jalaliDay: string;
  hours: Record<string, number | WinccHourlyEntry>;
}>> {
  const rows = await db
    .select()
    .from(settings)
    .where(and(gte(settings.key, `winccHourly:${fromDay}`), lte(settings.key, `winccHourly:${toDay}`)));
  const out: Array<{ jalaliDay: string; hours: Record<string, number | WinccHourlyEntry> }> = [];
  for (const row of rows) {
    if (!row.key.startsWith("winccHourly:")) continue;
    const jalaliDay = row.key.slice("winccHourly:".length);
    if (jalaliDay < fromDay || jalaliDay > toDay) continue;
    const map = row.value as WinccHourlyDayMap | null;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    const hours = map[targetId];
    if (hours && typeof hours === "object" && !Array.isArray(hours)) {
      out.push({ jalaliDay, hours });
    }
  }
  return out.sort((a, b) => a.jalaliDay.localeCompare(b.jalaliDay));
}

async function loadWinccHourlyDayAllTargets(day: string): Promise<WinccHourlyDayMap> {
  const rows = await db
    .select()
    .from(settings)
    .where(and(gte(settings.key, `winccHourly:${day}`), lte(settings.key, `winccHourly:${day}`)));
  const row = rows[0];
  if (!row || !row.value || typeof row.value !== "object" || Array.isArray(row.value)) return {};
  return row.value as WinccHourlyDayMap;
}

export const REPORT_KINDS: Record<string, string> = {
  trend: "گزارش روند پارامتر",
  daily: "پایش روزانه",
  handover: "گزارش رسمی تحویل شیفت",
  monthly_operations: "گزارش ماهانهٔ بهره‌برداری",
  motor_hours: "کارکرد روزانه و ماهانهٔ موتورها",
  monthly_totals: "توتال ماهانهٔ دبی (m³)",
  aux: "تجهیزات جانبی",
  motor_service: "سرویس موتور اصلی",
  motor_overhaul: "سرویس اورهال موتور اصلی",
  motor_state: "تاریخچهٔ تغییر وضعیت سرویس موتور",
  megger: "تست مگر",
  oil: "تعویض روغن پمپ",
  pm: "نگهداشت / PM",
  registry: "لیست تجهیزات",
  repair_request: "درخواست تعمیرات و خدمات فنی",
  // نوع گزارش قدیمی «دستیار هوشمند» (حذف‌شده در ۱.۴.۵۸): فقط برای نمایش/چاپ گزارش‌های ازپیش‌ثبت‌شده؛ گزارش تازه‌ای با این نوع ساخته نمی‌شود.
  assistant_manual: "گزارش دستی مدیر", 
};

type ShiftLike = { key: string; label: string; members: string[] };

export async function buildOperationalPayload(kind: "daily" | "aux", day: string, shift: ShiftLike) {
  const op = operationalDay();
  const marker = (await db.select().from(settings).where(eq(settings.key, "processIntervalsV2StartDay")).limit(1))[0];
  const scheduleStartDay = typeof marker?.value === "string" ? marker.value : op.day;
  const legacySchedule = day < scheduleStartDay;
  const dayStartHour = legacySchedule ? 7 : 6;
  const dayStart = `${day} ${String(dayStartHour).padStart(2, "0")}:00:00`;
  const nextDay = addDaysToDay(day, 1);
  const nextStart = `${nextDay} ${String(dayStartHour).padStart(2, "0")}:00:00`;
  const dayEnd = `${nextDay} ${String((dayStartHour + 23) % 24).padStart(2, "0")}:59:59`;
  const [processRows, totalRows, motorRows, equipmentRows, serviceRows, noteRows, thresholds, stateLogs, winccHourlyDay] = await Promise.all([
    db.select().from(processReadingsAll).where(eq(processReadingsAll.day, day)),
    db.select().from(dailyTotals).where(eq(dailyTotals.day, day)).limit(1),
    db.select().from(motors),
    db.select().from(equipment).where(eq(equipment.deletedAt, "")),
    db.select().from(equipmentReports).where(and(gte(equipmentReports.at, dayStart), lte(equipmentReports.at, dayEnd))).orderBy(desc(equipmentReports.id)),
    db.select().from(operatorNotes).where(eq(operatorNotes.day, day)).orderBy(desc(operatorNotes.id)).limit(1),
    getProcessThresholds(),
    db.select({ id: motorStateLogs.id, tag: motorStateLogs.tag, fromState: motorStateLogs.fromState, toState: motorStateLogs.toState, at: motorStateLogs.at })
      .from(motorStateLogs).where(inArray(motorStateLogs.tag, MOTORS.map((motor) => motor.tag)))
      .orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
    loadWinccHourlyDayAllTargets(day),
  ]);
  const total = totalRows[0];
  const note = noteRows[0];
  const manualNote = parseManualReport(note?.text ?? "");
  const stateLogsByTag = new Map<string, typeof stateLogs>();
  for (const entry of stateLogs) stateLogsByTag.set(entry.tag, [...(stateLogsByTag.get(entry.tag) ?? []), entry]);
  const historicalState = (motor: (typeof motorRows)[number]) =>
    motorStateAtDayEnd(motor.state, stateLogsByTag.get(motor.tag) ?? [], dayEnd);

  const process = PROCESS_PARAMS.map((p) => {
    const rows = processRows.filter((r) => r.tag === p.tag).sort((a, b) => b.intervalIndex - a.intervalIndex);
    const latest = rows[0];
    return {
      tag: p.tag,
      label: p.label,
      unit: p.unit,
      value: latest?.value ?? null,
      out: latest ? thresholdSeverity(latest.value, thresholds[p.tag]) !== "ok" : false,
      byInterval: INTERVALS.map((_, i) => {
        const storedIndex = storedIntervalForCurrent(i, legacySchedule);
        return storedIndex === null ? null : rows.find((r) => r.intervalIndex === storedIndex)?.value ?? null;
      }),
      legacyByInterval: legacySchedule
        ? LEGACY_INTERVALS.map((_, i) => rows.find((r) => r.intervalIndex === i)?.value ?? null)
        : [],
    };
  });

  const winccHourly = Object.entries(winccHourlyDay).map(([targetId, hoursObj]) => {
    const hours: Record<string, number | null> = {};
    for (let h = 1; h <= 24; h += 1) {
      const raw = hoursObj?.[String(h)];
      const val = typeof raw === "number" ? raw : raw?.v;
      hours[String(h)] = typeof val === "number" && Number.isFinite(val) ? val : null;
    }
    return { targetId, hours };
  });

  const empty = processRows.length === 0 && winccHourly.length === 0 && !total && !manualNote.operations.trim() && !manualNote.failures.trim() && !manualNote.checks?.some((row) => row.includes("1"));
  return {
    kind,
    day,
    empty,
    generatedAt: jalaliNow(),
    weekday: day === op.day ? op.weekday : "",
    shift: { key: shift.key, label: shift.label, members: shift.members },
    process,
    winccHourly,
    intervalLabels: INTERVALS.map((slot) => slot.label),
    total: total?.value ?? null,
    motorsOn: motorRows.filter((m) => historicalState(m) === "on").map((m) => m.tag),
    motorsOff: motorRows.filter((m) => historicalState(m) === "off").map((m) => m.tag),
    motorsService: motorRows.filter((m) => historicalState(m) === "service").map((m) => m.tag),
    note: note?.text ?? "",
    equipment: equipmentRows
      .filter((e) => e.isAux)
      .map((e) => ({ tag: e.tag, name: e.name, category: e.category, statusFa: STATUS_FA[e.status] ?? e.status, safetyCritical: e.safetyCritical, description: e.description, descriptionAt: e.descriptionAt })),
    serviceReports: serviceRows
      .filter((s) => s.at >= dayStart && s.at < nextStart)
      .map((s) => ({ tag: s.tag, kind: s.kind, reason: s.reason, operator: s.operator, at: s.at })),
  };
}

export async function buildShiftHandoverPayload(day: string, shift: ShiftLike) {
  const base = await buildOperationalPayload("daily", day, shift);
  const [motorLogRows, motorRows, openAlertRows, todayAlertRows, chatRow] = await Promise.all([
    db.select().from(motorStateLogs).where(inArray(motorStateLogs.tag, MOTORS.map((motor) => motor.tag))).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
    db.select().from(motors),
    db.select().from(alerts).where(eq(alerts.resolvedAt, "")).orderBy(desc(alerts.id)).limit(40),
    db.select().from(alerts).where(eq(alerts.day, day)).orderBy(desc(alerts.id)).limit(40),
    db.select().from(settings).where(eq(settings.key, "peerChatMessages")).limit(1),
  ]);
  const rawChat = chatRow[0]?.value;
  const chatList = Array.isArray(rawChat) ? rawChat : [];
  const recentChat = chatList.slice(-15).map((item) => {
    const m = (item ?? {}) as Record<string, unknown>;
    return {
      fromSystem: m.fromSystem === 2 ? 2 : 1,
      senderLabel: String(m.senderLabel ?? ""),
      text: String(m.text ?? ""),
      at: String(m.at ?? ""),
    };
  });
  const handoverLogsByTag = new Map<string, MotorHourLog[]>();
  for (const logRow of motorLogRows) {
    const instant = parseStoredInstant(logRow.at);
    if (instant === null) continue;
    const entry: MotorHourLog = { tag: logRow.tag, fromState: logRow.fromState, toState: logRow.toState, at: logRow.at, instant };
    const list = handoverLogsByTag.get(logRow.tag);
    if (list) list.push(entry);
    else handoverLogsByTag.set(logRow.tag, [entry]);
  }
  const handoverNow = Date.now();
  const motorsSnapshot = MOTORS.map((meta) => {
    const row = motorRows.find((r) => r.tag === meta.tag);
    const lifetime = row ? motorLifetimeHours({ ...resolveMotorAnchor(row), logs: handoverLogsByTag.get(meta.tag) ?? [], nowMs: handoverNow }) : 0;
    return {
      tag: meta.tag,
      pumpTag: meta.pumpTag,
      state: row?.state ?? "off",
      stateFa: STATUS_FA[row?.state ?? "off"] ?? "خاموش",
      totalHours: Math.round(lifetime * 10) / 10,
      hoursSinceService: Math.max(0, Math.round((lifetime - (row?.lastServiceHours ?? 0)) * 10) / 10),
    };
  });
  return {
    ...base,
    kind: "handover",
    empty: false,
    motorsSnapshot,
    openAlerts: openAlertRows.map((a) => ({
      id: a.id,
      at: a.at,
      tag: a.tag,
      severity: a.severity,
      message: a.message,
      seenAt: a.seenAt,
      actedAt: a.actedAt,
    })),
    resolvedTodayAlerts: todayAlertRows
      .filter((a) => Boolean(a.resolvedAt))
      .map((a) => ({
        id: a.id,
        at: a.at,
        resolvedAt: a.resolvedAt,
        tag: a.tag,
        message: a.message,
      })),
    recentChat,
  };
}

export async function createReport(input: { kind: string; day: string; shift: ShiftLike; payload: Record<string, unknown>; title?: string }, d: typeof db = db) {
  const title = input.title ?? `${REPORT_KINDS[input.kind] ?? input.kind} — ${input.day}`;
  const operators = `${input.shift.label}${input.shift.members.length ? ` — ${input.shift.members.join(" و ")}` : ""}`;
  const createdAt = jalaliNow();
  const row = await d
    .insert(reports)
    .values({ kind: input.kind, title, day: input.day, shiftKey: input.shift.key, operators, createdAt, payload: input.payload })
    .returning({ id: reports.id });
  const id = row[0]?.id ?? 0;
  // Direct writes can persist immediately. Transactional callers persist after commit.
  if (id && d === db) {
    try { await persistReportFolder({ id, kind: input.kind, title, day: input.day, shiftKey: input.shift.key, operators, createdAt, payload: input.payload }); }
    catch (error) { console.error("[reports] saved report folder could not be written", id, error); }
  }
  return id;
}

export async function buildRegistryPayload(tags: string[] | null, category: string | null) {
  const rows = await db.select().from(equipment).where(eq(equipment.deletedAt, ""));
  const pm = await db.select().from(pmRecords).orderBy(desc(pmRecords.id)).limit(500);
  const svc = await db.select().from(equipmentReports).orderBy(desc(equipmentReports.id)).limit(500);
  const filtered = rows.filter((e) => (tags ? tags.includes(e.tag) : true)).filter((e) => (category ? e.category === category : true));
  return {
    generatedAt: jalaliNow(),
    scope: tags ? (tags.length === 1 ? "single" : "batch") : category ? "category" : "all",
    category,
    items: filtered.map((e) => ({
      tag: e.tag,
      name: e.name,
      category: e.category,
      spec: e.spec,
      plate: e.plate,
      partNumbers: e.partNumbers,
      location: e.location,
      statusFa: STATUS_FA[e.status] ?? e.status,
      description: e.description,
      lastPm: pm.find((p) => p.tag === e.tag)?.day ?? "—",
      lastService: svc.find((s) => s.tag === e.tag)?.at ?? "—",
    })),
  };
}

export async function latestMotorRecords(tag: string, d: typeof db = db) {
  const [service, megger, oil] = await Promise.all([
    d.select().from(motorServices).where(and(eq(motorServices.tag, tag), eq(motorServices.serviceKind, "monthly"))).orderBy(desc(motorServices.id)).limit(1),
    d.select().from(meggerTests).where(eq(meggerTests.tag, tag)).orderBy(desc(meggerTests.id)).limit(1),
    d.select().from(oilChanges).where(eq(oilChanges.tag, tag)).orderBy(desc(oilChanges.id)).limit(1),
  ]);
  return { service: service[0] ?? null, megger: megger[0] ?? null, oil: oil[0] ?? null };
}


/* ---------- گزارش روند پارامتر (بازهٔ دلخواه، از اولین ثبت تا هر بازه) ---------- */
export type TrendPoint = { x: string; y: number; day: string; interval: number; shift: string; slotLabel?: string };

function intervalLabelFor(day: string, interval: number, scheduleStartDay: string) {
  const slots = day < scheduleStartDay ? LEGACY_INTERVALS : INTERVALS;
  return slots[interval]?.label ?? `#${interval + 1}`;
}

const DAY_RE = /^\d{4}\/\d{2}\/\d{2}$/;

export function normalizeRange(from: string, to: string, fallbackFrom: string, fallbackTo: string) {
  let f = DAY_RE.test(from) ? from : fallbackFrom;
  let t = DAY_RE.test(to) ? to : fallbackTo;
  if (f > t) [f, t] = [t, f];
  return { from: f, to: t };
}

function trendStats(points: TrendPoint[]) {
  const values = points.map((p) => p.y);
  if (!values.length) return { count: 0, avg: null as number | null, min: null as number | null, max: null as number | null };
  return {
    count: values.length,
    avg: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)),
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

async function onlyRunningMotorReadings<T extends { tag: string; day: string; intervalIndex: number; recordedAt: string }>(rows: T[]): Promise<T[]> {
  const tags = [...new Set(rows.map((row) => row.tag))];
  if (!tags.length) return [];
  const [logs, currentMotors] = await Promise.all([
    db.select().from(motorStateLogs).where(inArray(motorStateLogs.tag, tags)),
    db.select().from(motors).where(inArray(motors.tag, tags)),
  ]);
  return rows.filter((row) => {
    const fallbackHours = [12, 18, 24, 6][row.intervalIndex] ?? 12;
    const readingAt = parseStoredInstant(row.recordedAt) ?? parseStoredInstant(`${row.day} ${String(fallbackHours % 24).padStart(2, "0")}:00:00`);
    if (readingAt === null) return false;
    const history = logs.filter((log) => log.tag === row.tag)
      .map((log) => ({ ...log, instant: parseStoredInstant(log.at) }))
      .filter((log) => log.instant !== null)
      .sort((a, b) => (a.instant as number) - (b.instant as number) || a.id - b.id);
    if (history.length) {
      let state = history[0].fromState;
      for (const entry of history) {
        if ((entry.instant as number) > readingAt) break;
        state = entry.toState;
      }
      return state === "on";
    }
    const current = currentMotors.find((motor) => motor.tag === row.tag);
    const changedAt = current ? parseStoredInstant(current.stateChangedAt) : null;
    // Without transitions, only include readings that are provably after a recorded start.
    return current?.state === "on" && changedAt !== null && readingAt >= changedAt;
  });
}

function groupDaily(rows: { day: string; value: number }[]): TrendPoint[] {
  const map = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const e = map.get(r.day) ?? { sum: 0, n: 0 };
    e.sum += r.value; e.n += 1;
    map.set(r.day, e);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, e]) => ({ x: day.slice(2), y: Number((e.sum / e.n).toFixed(2)), day, interval: -1, shift: `${e.n} ثبت` }));
}

export async function buildTrendPayload(
  scope: "process" | "motor",
  tag: string,
  param: string,
  from: string,
  to: string,
  compare: boolean,
) {
  const scheduleMarker = (await db.select().from(settings).where(eq(settings.key, "processIntervalsV2StartDay")).limit(1))[0];
  const scheduleStartDay = typeof scheduleMarker?.value === "string" ? scheduleMarker.value : operationalDay().day;
  if (scope === "process") {
    const meta = PROCESS_PARAMS.find((p) => p.tag === tag);
    if (!meta) throw new Error("پارامتر نامعتبر است");
    const [rows, winccDays] = await Promise.all([
      db
        .select()
        .from(processReadingsAll)
        .where(and(eq(processReadingsAll.tag, tag), gte(processReadingsAll.day, from), lte(processReadingsAll.day, to))),
      loadWinccHourlyRange(from, to, `process:${tag}`),
    ]);
    const mergedPoints = mergeOperatorAndWinccTrendPoints({
      operatorRows: rows.map((r) => ({
        day: r.day,
        intervalIndex: r.intervalIndex,
        value: r.value,
        shiftKey: r.shiftKey,
        recordedAt: r.recordedAt,
        slotLabel: intervalLabelFor(r.day, r.intervalIndex, scheduleStartDay),
      })),
      winccDays,
    });
    const grouped = mergedPoints.length > 1500;
    const points: TrendPoint[] = grouped
      ? groupDaily(mergedPoints.map((p) => ({ day: p.day, value: p.y })))
      : mergedPoints;
    return { scope, tag, param: tag, compare: false, label: meta.label, unit: meta.unit, from, to, grouped: grouped ? "day" : "interval", points: sampleTrendPoints(points, 5000), truncated: points.length > 5000, stats: trendStats(points) };
  }
  const meta = MOTOR_PARAMS.find((p) => p.key === param);
  if (!meta) throw new Error("پارامتر نامعتبر است");
  if (compare) {
    const fetchedRows = await db.select().from(motorReadingsAll).where(and(eq(motorReadingsAll.param, param), gte(motorReadingsAll.day, from), lte(motorReadingsAll.day, to)));
    const rows = [
      ...(await onlyRunningMotorReadings(fetchedRows.filter((r) => r.shiftKey !== "wincc"))),
      ...fetchedRows.filter((r) => r.shiftKey === "wincc"),
    ];
    const winccByMotor = await Promise.all(MOTORS.map(async (m) => ({
      tag: m.tag,
      days: await loadWinccHourlyRange(from, to, `motor:${m.tag}:${param}`),
    })));
    const points: TrendPoint[] = MOTORS.flatMap((m) => {
      const opForMotor = rows.filter((r) => r.tag === m.tag);
      const winccDays = winccByMotor.find((w) => w.tag === m.tag)?.days ?? [];
      const merged = mergeOperatorAndWinccTrendPoints({
        operatorRows: opForMotor.map((r) => ({
          day: r.day,
          intervalIndex: r.intervalIndex,
          value: r.value,
          shiftKey: r.shiftKey,
          recordedAt: r.recordedAt,
          slotLabel: intervalLabelFor(r.day, r.intervalIndex, scheduleStartDay),
        })),
        winccDays,
      });
      return merged.length ? [{ x: m.pumpTag, y: Number((merged.reduce((a, b) => a + b.y, 0) / merged.length).toFixed(2)), day: from, interval: -1, shift: `${merged.length} ثبت` }] : [];
    });
    return { scope, tag: "", param, compare: true, label: meta.label, unit: meta.unit, from, to, grouped: "motor", points, truncated: false, stats: trendStats(points.filter((p) => p.y > 0)) };
  }
  const [fetchedRows, winccDays] = await Promise.all([
    db.select().from(motorReadingsAll).where(and(eq(motorReadingsAll.tag, tag), eq(motorReadingsAll.param, param), gte(motorReadingsAll.day, from), lte(motorReadingsAll.day, to))),
    loadWinccHourlyRange(from, to, `motor:${tag}:${param}`),
  ]);
  const rows = [
    ...(await onlyRunningMotorReadings(fetchedRows.filter((r) => r.shiftKey !== "wincc"))),
    ...fetchedRows.filter((r) => r.shiftKey === "wincc"),
  ];
  const mergedPoints = mergeOperatorAndWinccTrendPoints({
    operatorRows: rows.map((r) => ({
      day: r.day,
      intervalIndex: r.intervalIndex,
      value: r.value,
      shiftKey: r.shiftKey,
      recordedAt: r.recordedAt,
      slotLabel: intervalLabelFor(r.day, r.intervalIndex, scheduleStartDay),
    })),
    winccDays,
  });
  const grouped = mergedPoints.length > 1500;
  const points: TrendPoint[] = grouped
    ? groupDaily(mergedPoints.map((p) => ({ day: p.day, value: p.y })))
    : mergedPoints;
  return { scope, tag, param, compare: false, label: `${tag} — ${meta.label} (${meta.key})`, unit: meta.unit, from, to, grouped: grouped ? "day" : "interval", points: sampleTrendPoints(points, 5000), truncated: points.length > 5000, stats: trendStats(points) };
}

export async function buildMotorHoursPayload(month: string) {
  const tags = MOTORS.map((motor) => motor.tag);
  const [logsRaw, currentRows] = await Promise.all([
    db.select().from(motorStateLogs).where(inArray(motorStateLogs.tag, tags)).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
    db.select({ tag: motors.tag, state: motors.state, stateChangedAt: motors.stateChangedAt }).from(motors).where(inArray(motors.tag, tags)),
  ]);
  const logs: MotorHourLog[] = logsRaw.flatMap((log) => {
    const instant = parseStoredInstant(log.at);
    return instant === null ? [] : [{ tag: log.tag, fromState: log.fromState, toState: log.toState, at: log.at, instant, hoursDelta: log.hoursDelta ?? null }];
  });
  return computeMonthlyMotorHours({ month, logs, currentRows, nowMs: Date.now() });
}

export async function buildMonthlyTotalsPayload(year: number, month: number) {
  const rows = await db
    .select()
    .from(dailyTotals)
    .where(and(gte(dailyTotals.day, `${year}/${pad(month)}/01`), lte(dailyTotals.day, `${year}/${pad(month)}/31`)))
    .orderBy(dailyTotals.day);
  const map = new Map(rows.map((r) => [r.day, r.value]));
  const days = monthDaysOf(year, month);
  const table = Array.from({ length: days }, (_, i) => {
    const day = `${year}/${pad(month)}/${pad(i + 1)}`;
    return { d: i + 1, day, value: map.get(day) ?? null };
  });
  const sum = table.reduce((a, t) => a + (t.value ?? 0), 0);
  const count = table.filter((t) => t.value !== null).length;
  return {
    year,
    month,
    monthLabel: `${PERSIAN_MONTHS[month - 1]} ${year}`,
    days,
    count,
    sum,
    rows: table,
  };
}

