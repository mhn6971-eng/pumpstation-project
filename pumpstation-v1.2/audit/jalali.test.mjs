import * as J from "../src/lib/jalali.ts";
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} | ${name} | got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); };

// month lengths & leap years
eq("Esfand 1403 (leap) length", J.jalaaliMonthLength(1403, 12), 30);
eq("Esfand 1404 (non-leap) length", J.jalaaliMonthLength(1404, 12), 29);
eq("Esfand 1408 (leap) length", J.jalaaliMonthLength(1408, 12), 30);
eq("Mehr length", J.jalaaliMonthLength(1405, 7), 30);
eq("Farvardin length", J.jalaaliMonthLength(1405, 1), 31);
eq("isLeap 1403", J.isLeapJalaali(1403), true);
eq("isLeap 1404", J.isLeapJalaali(1404), false);

// known conversion pairs
eq("2026-11-04 -> jalali", J.toJalaali(2026, 11, 4), { jy: 1405, jm: 8, jd: 13 });
eq("2025-03-21 -> jalali", J.toJalaali(2025, 3, 21), { jy: 1404, jm: 1, jd: 1 });
eq("jalali 1404/01/01 -> greg", J.toGregorian(1404, 1, 1), { gy: 2025, gm: 3, gd: 21 });
eq("Nowruz 1405", J.toGregorian(1405, 1, 1), { gy: 2026, gm: 3, gd: 21 });

// Motor running-time accrual survives app/process restarts and reads legacy Tehran timestamps.
const startMs = Date.parse("2026-11-04T03:30:00.000Z");
eq("legacy Jalali motor timestamp → Tehran epoch", J.parseStoredInstant("1405/08/13 07:00:00"), startMs);
eq("legacy stamped motor timestamp → Tehran epoch", J.parseStoredInstant("1405-08-13_07-00-00"), startMs);
eq("ISO motor timestamp", J.parseStoredInstant("2026-11-04T03:30:00.000Z"), startMs);
eq("one hour ON accrues through persisted start time", J.motorHoursAt(50, "on", "2026-11-04T03:30:00.000Z", startMs + 3_600_000), 51);
eq("25 hours ON accrue across an assumed computer outage", J.motorHoursAt(50, "on", "2026-11-04T03:30:00.000Z", startMs + 25 * 3_600_000), 75);
eq("multiple years ON use elapsed time rather than process uptime", J.motorHoursAt(50, "on", "2026-11-04T03:30:00.000Z", startMs + 3 * 365 * 24 * 3_600_000), 26330);
eq("one hour ON accrues from legacy time", J.motorHoursAt(2, "on", "1405/08/13 07:00:00", startMs + 3_600_000), 3);
eq("OFF does not accrue time", J.motorHoursAt(50, "off", "2026-11-04T03:30:00.000Z", startMs + 3_600_000), 50);
eq("malformed start time does not invent runtime", J.motorHoursAt(50, "on", "invalid", startMs + 3_600_000), 50);
eq("clock earlier than start does not subtract hours", J.motorHoursAt(50, "on", "2026-11-04T03:30:00.000Z", startMs - 1), 50);

// day arithmetic across year/month boundaries
eq("addDays 1405/12/29 +1", J.addDaysToDay("1405/12/29", 1), "1406/01/01");
eq("addDays 1404/12/29 +1 (non-leap→next)", J.addDaysToDay("1404/12/29", 1), "1405/01/01");
eq("addDays 1405/01/01 -1", J.addDaysToDay("1405/01/01", -1), "1404/12/29");
eq("addDays 1405/07/01 -1", J.addDaysToDay("1405/07/01", -1), "1405/06/31");
eq("roundtrip 1000 days", (() => { let d = "1405/08/13"; for (let i = 0; i < 1000; i++) d = J.addDaysToDay(d, 1); for (let i = 0; i < 1000; i++) d = J.addDaysToDay(d, -1); return d; })(), "1405/08/13");
eq("add one PM month", J.addIntervalToDay("1405/08/30", 1, "month"), "1405/09/30");
eq("clamp PM month at Esfand", J.addIntervalToDay("1404/11/30", 1, "month"), "1404/12/29");
eq("add one PM year", J.addIntervalToDay("1404/12/29", 1, "year"), "1405/12/29");
eq("PM week is seven operational days", J.addIntervalToDay("1405/08/13", 2, "week"), "1405/08/27");
eq("PM due-day distance", J.daysBetweenJalaliDays("1405/08/13", "1405/08/20"), 7);
eq("valid PM due day", J.isValidJalaliDay("1405/08/30"), true);
eq("invalid PM due day rejected", J.isValidJalaliDay("1405/12/30"), false);

// operational day: 7am rotation, Tehran timezone. Display and capture sequence is 12,18,24,06.
const op = (iso) => J.operationalDay(new Date(iso));
eq("05:59 Tehran = previous operational day, 24:00 slot", op("2026-11-04T02:29:00Z").day + "/" + op("2026-11-04T02:29:00Z").intervalIndex, "1405/08/12/2");
eq("06:01 Tehran = previous operational day, 06:00 final slot", op("2026-11-04T02:31:00Z").day + "/" + op("2026-11-04T02:31:00Z").intervalIndex, "1405/08/12/3");
eq("06:59 Tehran = previous operational day, 06:00 final slot", op("2026-11-04T03:29:00Z").day + "/" + op("2026-11-04T03:29:00Z").intervalIndex, "1405/08/12/3");
eq("07:00 Tehran = new operational day, 12:00 first slot", op("2026-11-04T03:30:00Z").day + "/" + op("2026-11-04T03:30:00Z").intervalIndex, "1405/08/13/0");
eq("legacy operational day boundary remains 07:00", J.operationalDay(new Date("2026-11-04T02:29:00Z"), 7).day, "1405/08/12");
eq("legacy 06:00–07:00 slot", J.legacyIntervalIndexForHour(6), 5);
eq("06:00 Tehran recording slot", op("2026-11-04T02:30:00Z").intervalIndex, 3);
eq("07:00 Tehran recording slot", op("2026-11-04T03:30:00Z").intervalIndex, 0);
eq("12:00 Tehran recording slot", op("2026-11-04T08:30:00Z").intervalIndex, 0);
eq("18:00 Tehran recording slot", op("2026-11-04T14:30:00Z").intervalIndex, 1);
eq("24:00 Tehran recording slot", op("2026-11-04T20:30:00Z").intervalIndex, 2);
eq("16:00 Tehran interval", op("2026-11-04T12:30:00Z").intervalIndex, 0);
eq("22:00 Tehran interval", op("2026-11-04T18:30:00Z").intervalIndex, 1);
eq("02:00 Tehran interval", op("2026-11-04T22:30:00Z").intervalIndex, 2);
eq("04:00 Tehran interval", op("2026-11-04T00:30:00Z").intervalIndex, 2);
eq("configured order labels", J.INTERVALS.map((x) => x.label), ["۱۲:۰۰", "۱۸:۰۰", "۲۴:۰۰", "۰۶:۰۰"]);
eq("legacy slots map to current 12/18/24/06 slots", J.CURRENT_TO_LEGACY_INTERVAL.map((i) => J.LEGACY_INTERVALS[i].label), ["۱۱ تا ۱۵", "۱۵ تا ۱۹", "۲۳ تا ۳", "۳ تا ۷"]);
eq("legacy-to-current hides only unmatched historical slots", J.LEGACY_INTERVALS.map((_, i) => J.currentIntervalForStored(i, true)), [null, 0, 1, null, 2, 3]);
eq("current slot writes map to preserved legacy DB indices", J.INTERVALS.map((_, i) => J.storedIntervalForCurrent(i, true)), [1, 2, 4, 5]);
eq("current schedule indices remain unchanged", J.INTERVALS.map((_, i) => J.storedIntervalForCurrent(i, false)), [0, 1, 2, 3]);
eq("weekday at 2026-11-04", op("2026-11-04T12:30:00Z").weekday, "چهارشنبه");

// digit conversion
eq("faDigits", J.faDigits("PIT-001 12"), "PIT-۰۰۱ ۱۲");

console.log(fails ? `\n${fails} FAILED` : "\nall jalali tests passed");
if (fails) process.exitCode = 1;
