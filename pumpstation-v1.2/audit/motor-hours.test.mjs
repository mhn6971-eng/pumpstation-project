import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { computeMonthlyMotorHours, formatMotorHoursCompact } from "../src/lib/motor-hours.ts";
import { parseStoredInstant } from "../src/lib/jalali.ts";

// 1. Fresh install on day 10 of Aban 1405 with zero logs -> elapsed days = 0h (never "نامشخص · 0/10"), future days = future:true
{
  const nowMs = parseStoredInstant("1405/08/10 12:00:00");
  assert.ok(nowMs !== null);
  const res = computeMonthlyMotorHours({
    month: "1405/08",
    logs: [],
    currentRows: [{ tag: "M-01", state: "off", stateChangedAt: "" }],
    nowMs,
  });
  assert.equal(res.daily.length, 30, "Aban must list all 30 days from 01 to 30");
  assert.equal(res.daily[0].day, "1405/08/01");
  assert.equal(res.daily[29].day, "1405/08/30");
  assert.equal(res.daily[9].day, "1405/08/10");
  assert.equal(res.daily[9].future, false);
  assert.equal(res.daily[10].day, "1405/08/11");
  assert.equal(res.daily[10].future, true);
  assert.equal(res.monthly[0].hours, 0);
  assert.equal(res.monthly[0].elapsedDays, 10);
  assert.equal(res.monthly[0].monthDays, 30);
  assert.equal(res.stationTotalHours, 0);
}

// 2. Multi-day run + same-day run + partial today -> exact daily hours and monthly total
{
  const logs = [
    { tag: "M-01", fromState: "off", toState: "on", at: "1405/08/02 20:00:00", instant: parseStoredInstant("1405/08/02 20:00:00") },
    { tag: "M-01", fromState: "on", toState: "off", at: "1405/08/04 04:00:00", instant: parseStoredInstant("1405/08/04 04:00:00") },
    { tag: "M-01", fromState: "off", toState: "on", at: "1405/08/10 06:00:00", instant: parseStoredInstant("1405/08/10 06:00:00") },
    { tag: "M-02", fromState: "off", toState: "on", at: "1405/08/05 10:00:00", instant: parseStoredInstant("1405/08/05 10:00:00") },
    { tag: "M-02", fromState: "on", toState: "off", at: "1405/08/05 15:30:00", instant: parseStoredInstant("1405/08/05 15:30:00") },
  ];
  const nowMs = parseStoredInstant("1405/08/10 12:00:00");
  const res = computeMonthlyMotorHours({
    month: "1405/08",
    logs,
    currentRows: [
      { tag: "M-01", state: "on", stateChangedAt: "1405/08/10 06:00:00" },
      { tag: "M-02", state: "off", stateChangedAt: "1405/08/05 15:30:00" },
    ],
    nowMs,
  });
  const m1 = (dayIndex) => res.daily[dayIndex].motors[0];
  assert.equal(m1(0).hours, 0);    // 08/01
  assert.equal(m1(1).hours, 4);    // 08/02 20:00..24:00
  assert.equal(m1(2).hours, 24);   // 08/03 full 24h
  assert.equal(m1(3).hours, 4);    // 08/04 00:00..04:00
  assert.equal(m1(9).hours, 6);    // 08/10 06:00..12:00
  assert.equal(m1(9).partial, true);
  assert.equal(res.monthly[0].hours, 38);
  assert.equal(res.monthly[1].hours, 5.5);
  assert.equal(res.stationTotalHours, 43.5);
  assert.equal(res.daily[4].totalHours, 5.5);
}

// 3. Compact formatting and MotorCard UI check
assert.equal(formatMotorHoursCompact(52), "52h");
assert.equal(formatMotorHoursCompact(52.54), "52.5h");
assert.equal(formatMotorHoursCompact(0), "0h");

const cardSrc = readFileSync(path.resolve("src/components/MotorCard.tsx"), "utf8");
assert.ok(cardSrc.includes("formatMotorHoursCompact"), "MotorCard should use formatMotorHoursCompact");
assert.ok(cardSrc.includes("در ماه"), "MotorCard should show '<hours>h در ماه'");
assert.ok(!cardSrc.includes("نامشخص ·"), "MotorCard must no longer show 'نامشخص · 0/10 روز'");

// 4. Motor already running at the month boundary, first in-month log is its turn-off:
// monthly hours must equal the lifetime-clock delta (and thus the since-service delta).
{
  const { motorLifetimeHours, resolveMotorAnchor } = await import("../src/lib/motor-hours.ts");
  const logs = [
    { tag: "M-01", fromState: "on", toState: "off", at: "1405/10/10 08:00:00", instant: parseStoredInstant("1405/10/10 08:00:00") },
    { tag: "M-01", fromState: "off", toState: "on", at: "1405/10/10 10:00:00", instant: parseStoredInstant("1405/10/10 10:00:00") },
  ];
  const nowMs = parseStoredInstant("1405/11/01 00:00:00");
  const res = computeMonthlyMotorHours({
    month: "1405/10",
    logs,
    currentRows: [{ tag: "M-01", state: "on", stateChangedAt: "1405/10/10 10:00:00" }],
    nowMs,
  });
  assert.equal(res.monthly[0].hours, 718, "runtime from month start to first in-month log must be counted");
  assert.equal(res.daily[0].motors[0].hours, 24);
  assert.equal(res.daily[9].motors[0].hours, 22); // 00:00-08:00 on, 10:00-24:00 on
  const anchor = resolveMotorAnchor({ hoursBase: 1000, baseAt: "1405/09/20 00:00:00", baseState: "on", totalHours: 1000, stateChangedAt: "1405/10/10 10:00:00", state: "on" });
  const delta = motorLifetimeHours({ ...anchor, logs, nowMs }) - motorLifetimeHours({ ...anchor, logs, nowMs: parseStoredInstant("1405/10/01 00:00:00") });
  assert.equal(Number(delta.toFixed(2)), res.monthly[0].hours, "monthly hours must match the lifetime clock increase");
}

console.log("PASS | monthly motor hours (1st-to-end-of-month daily breakdown, monthly totals, and compact card badge)");
