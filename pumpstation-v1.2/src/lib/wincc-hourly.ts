import { faDigits, pad } from "./jalali.ts";

export type WinccHourlyEntry = {
  /** Value at this hour */
  v: number;
  /** Original WinCC timestamp string */
  t?: string;
};

export type WinccHourlyDayMap = Record<string, Record<string, number | WinccHourlyEntry>>;

export type MergedTrendPoint = {
  x: string;
  y: number;
  day: string;
  interval: number;
  shift: string;
  slotLabel?: string;
};

/**
 * Parse `recordedAt` like "1405/09/06 13:02:15" or "1405/09/06 13:02" into day + hour + minute.
 */
export function parseRecordedClock(recordedAt: string, fallbackDay: string, fallbackInterval: number): {
  day: string;
  hour: number;
  minute: number;
} {
  const m = /(\d{4}\/\d{2}\/\d{2})\s+(\d{1,2}):(\d{2})/.exec(String(recordedAt ?? ""));
  if (m) {
    return {
      day: m[1],
      hour: Math.min(23, Math.max(0, Number(m[2]))),
      minute: Math.min(59, Math.max(0, Number(m[3]))),
    };
  }
  const fallbackHour = [12, 18, 0, 6][fallbackInterval] ?? 12;
  return { day: fallbackDay, hour: fallbackHour, minute: 0 };
}

/**
 * Rule from user:
 * - Operator recorded at 13:02 + WinCC at 13:00 -> keep BOTH (13:00 WinCC + 13:02 operator), do not touch operator's 13:02.
 * - Both recorded at exact 13:00 -> WinCC file takes priority ("اولویت با عدد فایله").
 */
export function mergeOperatorAndWinccTrendPoints(params: {
  operatorRows: Array<{
    day: string;
    intervalIndex: number;
    value: number;
    shiftKey: string;
    recordedAt: string;
    slotLabel: string;
  }>;
  winccDays: Array<{
    jalaliDay: string;
    hours: Record<string, number | WinccHourlyEntry>;
  }>;
}): MergedTrendPoint[] {
  type Sortable = MergedTrendPoint & { sortKey: string; isWincc: boolean };
  const byExactMinute = new Map<string, Sortable>();

  const makeSlot = (h1to24: number) => `${faDigits(pad(h1to24))}:۰۰`;
  const makeMinuteSlot = (h: number, m: number) => `${faDigits(pad(h))}:${faDigits(pad(m))}`;

  for (const r of params.operatorRows) {
    const clk = parseRecordedClock(r.recordedAt, r.day, r.intervalIndex);
    const hourForSort = r.shiftKey === "wincc"
      ? ([12, 18, 24, 6][r.intervalIndex] ?? clk.hour)
      : (clk.hour === 0 ? 24 : clk.hour);
    const minForSort = r.shiftKey === "wincc" ? 0 : clk.minute;
    const exactKey = `${r.day}|${pad(hourForSort)}:${pad(minForSort)}`;
    const clockLabel = r.shiftKey === "wincc"
      ? r.slotLabel
      : (minForSort !== 0 || hourForSort !== ([12, 18, 24, 6][r.intervalIndex] ?? hourForSort))
        ? makeMinuteSlot(clk.hour, clk.minute)
        : r.slotLabel;

    byExactMinute.set(exactKey, {
      x: `${r.day.slice(5)} ${clockLabel}`,
      y: r.value,
      day: r.day,
      interval: r.intervalIndex,
      shift: r.shiftKey === "wincc" ? "WinCC" : r.shiftKey,
      slotLabel: clockLabel,
      sortKey: `${r.day}|${pad(hourForSort)}:${pad(minForSort)}|${r.shiftKey === "wincc" ? "0" : "1"}`,
      isWincc: r.shiftKey === "wincc",
    });
  }

  for (const d of params.winccDays) {
    for (const [hStr, rawEntry] of Object.entries(d.hours ?? {})) {
      const h1to24 = Number(hStr);
      if (!Number.isInteger(h1to24) || h1to24 < 1 || h1to24 > 24) continue;
      const val = typeof rawEntry === "number" ? rawEntry : rawEntry?.v;
      if (typeof val !== "number" || !Number.isFinite(val)) continue;

      const exactKey = `${d.jalaliDay}|${pad(h1to24)}:00`;
      const clockLabel = makeSlot(h1to24);
      const interval = h1to24 >= 12 && h1to24 < 18 ? 0 : h1to24 >= 18 && h1to24 < 24 ? 1 : (h1to24 === 24 || h1to24 < 6) ? 2 : 3;

      byExactMinute.set(exactKey, {
        x: `${d.jalaliDay.slice(5)} ${clockLabel}`,
        y: val,
        day: d.jalaliDay,
        interval,
        shift: "WinCC",
        slotLabel: clockLabel,
        sortKey: `${d.jalaliDay}|${pad(h1to24)}:00|2`,
        isWincc: true,
      });
    }
  }

  return Array.from(byExactMinute.values())
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map(({ x, y, day, interval, shift, slotLabel }) => ({ x, y, day, interval, shift, slotLabel }));
}
