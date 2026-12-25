import { MOTORS } from "./domain.ts";
import { addDaysToDay, isValidJalaliDay, parseStoredInstant } from "./jalali.ts";

export type MotorHourLog = {
  tag: string;
  fromState: string;
  toState: string;
  at: string;
  instant: number;
};

export type MotorHourCurrent = {
  tag: string;
  state: string;
  stateChangedAt: string;
};

export type DailyMotorEntry = {
  tag: string;
  pumpTag: string;
  hours: number | null;
  complete: boolean;
  partial: boolean;
  future: boolean;
};

export type DailyMotorRow = {
  day: string;
  future: boolean;
  totalHours: number | null;
  motors: DailyMotorEntry[];
};

export type MonthlyMotorSummary = {
  tag: string;
  pumpTag: string;
  hours: number;
  complete: boolean;
  knownDays: number;
  elapsedDays: number;
  monthDays: number;
};

export type MonthlyMotorHoursResult = {
  month: string;
  daily: DailyMotorRow[];
  monthly: MonthlyMotorSummary[];
  stationTotalHours: number;
  note: string;
};

export function listJalaliMonthDays(month: string): string[] {
  const [year, monthNumber] = month.split("/").map(Number);
  const first = `${year}/${String(monthNumber).padStart(2, "0")}/01`;
  if (!isValidJalaliDay(first)) return [];
  const result: string[] = [];
  let day = first;
  while (day.startsWith(`${month}/`)) {
    result.push(day);
    day = addDaysToDay(day, 1);
  }
  return result;
}

function roundHours(ms: number): number {
  return Number((Math.max(0, ms) / 3_600_000).toFixed(2));
}

function computeMotorDays(
  tag: string,
  pumpTag: string,
  days: string[],
  motorLogs: MotorHourLog[],
  current: MotorHourCurrent | undefined,
  nowMs: number,
): DailyMotorEntry[] {
  const logs = [...motorLogs].sort((a, b) => a.instant - b.instant);
  if (!logs.length && current?.state === "on") {
    const startedAt = parseStoredInstant(current.stateChangedAt);
    if (startedAt !== null) {
      logs.push({ tag, fromState: "off", toState: "on", at: current.stateChangedAt, instant: startedAt });
    }
  }

  const firstStart = days.length ? parseStoredInstant(`${days[0]} 00:00:00`) : null;
  if (firstStart === null) {
    return days.map(() => ({ tag, pumpTag, hours: null, complete: false, partial: false, future: true }));
  }

  let logIndex = 0;
  let state = "off";
  if (logs.length) {
    let hasBefore = false;
    while (logIndex < logs.length && logs[logIndex].instant <= firstStart) {
      state = logs[logIndex].toState;
      logIndex += 1;
      hasBefore = true;
    }
    if (!hasBefore) {
      // No log before the 1st of the month: if the first recorded transition starts from
      // off/service/unknown, runtime prior to that transition is 0. If it starts from "on"
      // with no earlier start timestamp, keep pre-log state as "unknown" to avoid inventing 24h/day.
      state = logs[0].fromState === "on" ? "unknown" : logs[0].fromState;
    }
  } else if (current?.state === "on") {
    state = "unknown";
  } else {
    state = current?.state ?? "off";
  }

  const results: DailyMotorEntry[] = [];
  for (const day of days) {
    const start = parseStoredInstant(`${day} 00:00:00`);
    const nextDay = addDaysToDay(day, 1);
    const dayEnd = parseStoredInstant(`${nextDay} 00:00:00`);
    if (start === null || dayEnd === null) {
      results.push({ tag, pumpTag, hours: null, complete: false, partial: false, future: true });
      continue;
    }

    if (nowMs <= start) {
      results.push({ tag, pumpTag, hours: null, complete: false, partial: false, future: true });
      continue;
    }

    const end = Math.min(dayEnd, nowMs);
    let runningMs = 0;
    let segmentStart = start;
    while (logIndex < logs.length && logs[logIndex].instant < end) {
      const event = logs[logIndex];
      const eventAt = Math.max(start, Math.min(end, event.instant));
      if (state === "on" && eventAt > segmentStart) {
        runningMs += eventAt - segmentStart;
      }
      segmentStart = eventAt;
      state = event.toState;
      logIndex += 1;
    }
    if (state === "on" && end > segmentStart) {
      runningMs += end - segmentStart;
    }

    results.push({
      tag,
      pumpTag,
      hours: roundHours(runningMs),
      complete: true,
      partial: end < dayEnd,
      future: false,
    });
  }
  return results;
}

export function computeMonthlyMotorHours(params: {
  month: string;
  logs: MotorHourLog[];
  currentRows: MotorHourCurrent[];
  nowMs?: number;
}): MonthlyMotorHoursResult {
  const { month, logs, currentRows, nowMs = Date.now() } = params;
  const days = listJalaliMonthDays(month);
  const perMotor = MOTORS.map((motor) => {
    const current = currentRows.find((row) => row.tag === motor.tag);
    const motorLogs = logs.filter((log) => log.tag === motor.tag);
    return {
      tag: motor.tag,
      pumpTag: motor.pumpTag,
      days: computeMotorDays(motor.tag, motor.pumpTag, days, motorLogs, current, nowMs),
    };
  });

  const daily: DailyMotorRow[] = days.map((day, index) => {
    const entries = perMotor.map((motor) => motor.days[index]).filter(Boolean);
    const future = entries.every((entry) => entry.future);
    const totalHours = future
      ? null
      : Number(entries.reduce((sum, entry) => sum + (entry.hours ?? 0), 0).toFixed(2));
    return { day, future, totalHours, motors: entries };
  });

  const monthly: MonthlyMotorSummary[] = perMotor.map((motor) => {
    const elapsed = motor.days.filter((entry) => !entry.future);
    const known = elapsed.filter((entry) => entry.hours !== null);
    const hours = Number(known.reduce((sum, entry) => sum + (entry.hours ?? 0), 0).toFixed(2));
    return {
      tag: motor.tag,
      pumpTag: motor.pumpTag,
      hours,
      complete: elapsed.length > 0 && known.length === elapsed.length,
      knownDays: known.length,
      elapsedDays: elapsed.length,
      monthDays: days.length,
    };
  });

  const stationTotalHours = Number(monthly.reduce((sum, item) => sum + item.hours, 0).toFixed(2));
  return {
    month,
    daily,
    monthly,
    stationTotalHours,
    note: "ساعت کارکرد هر روز از یکم تا آخر ماه بر اساس لاگ تغییر وضعیت روشن/خاموش محاسبه می‌شود.",
  };
}

export function formatMotorHoursCompact(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}h`;
}
