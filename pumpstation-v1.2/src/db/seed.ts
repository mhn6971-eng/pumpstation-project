import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  shifts,
  settings,
  equipment,
  motors,
  processReadings,
  dailyTotals,
  motorReadings,
  operatorNotes,
  alerts,
  pmTemplates,
  channels,
} from "@/db/schema";
import {
  DEFAULT_SETTINGS,
  MOTORS,
  MOTOR_PARAMS,
  PROCESS_PARAMS,
  EQUIPMENT_SEED,
  AUX_TAGS,
  SAFETY_TAGS,
  PM_TEMPLATE_SEED,
  type Settings,
} from "@/lib/domain";
import { loadRosterFile, normalizeRosterDisplayText, resolveRoster, sampleRosterPath } from "@/lib/roster";
import { jelaliSeedDays, padSeedValue } from "@/lib/seed-helpers";
import { addDaysToDay, INTERVALS, jalaliNow, operationalDay } from "@/lib/jalali";
import { hashPin, verifyPin } from "@/lib/pin";

export async function getAllSettings(): Promise<Settings> {
  const rows = await db.select().from(settings);
  const stored: Record<string, unknown> = {};
  for (const row of rows) {
    // Per-shift records are not global settings and must not be sent wholesale
    // to the browser or written back by a concurrent settings update.
    if (!row.key.startsWith("shiftMembers:") && !row.key.startsWith("reportHidden:")) stored[row.key] = row.value;
  }
  return { ...DEFAULT_SETTINGS, ...(stored as Partial<Settings>) } as Settings;
}

export async function saveSettings(next: Partial<Settings>) {
  const merged = { ...(await getAllSettings()), ...next };
  // Only write explicitly requested keys; replaying a stale snapshot can
  // overwrite unrelated changes committed concurrently.
  for (const [key, value] of Object.entries(next)) {
    if (value === null || value === undefined) continue;
    await db
      .insert(settings)
      .values({ key, value: value as never })
      .onConflictDoUpdate({ target: settings.key, set: { value: value as never } });
  }
  return merged;
}

let seedPromise: Promise<void> | null = null;

export function ensureSeed() {
  if (!seedPromise) seedPromise = runSeed().catch((error) => {
    seedPromise = null;
    throw error;
  });
  return seedPromise;
}

async function runSeed() {
  const flag = await db
    .select()
    .from(settings)
    .where(sql`${settings.key} = 'seeded'`)
    .limit(1);
  if (flag.length > 0) {
    const scheduleMarker = (await db.select().from(settings).where(eq(settings.key, "processIntervalsV2StartDay")).limit(1))[0];
    if (!scheduleMarker) {
      const [processCount, motorCount] = await Promise.all([
        db.select({ count: sql<number>`count(*)::int` }).from(processReadings),
        db.select({ count: sql<number>`count(*)::int` }).from(motorReadings),
      ]);
      const hasLegacyReadings = (processCount[0]?.count ?? 0) + (motorCount[0]?.count ?? 0) > 0;
      const currentDay = operationalDay().day;
      // Existing data keeps the 07:00 operational-day boundary while transitioning
      // from the legacy 6-slot schedule to the unified 4-slot schedule.
      const legacyCurrentDay = operationalDay(new Date(), 7).day;
      const startDay = hasLegacyReadings ? addDaysToDay(legacyCurrentDay, 1) : currentDay;
      await db.insert(settings).values({ key: "processIntervalsV2StartDay", value: startDay }).onConflictDoNothing();
    }
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_SAMPLE_ROSTER !== "1") {
      const current = await db.select({ key: shifts.key, pin: shifts.pin }).from(shifts);
      const sample = loadRosterFile(sampleRosterPath());
      const samplePins = new Map(sample.map((entry) => [entry.key, entry.pin]));
      const hasSamplePin = current.some((entry) => {
        const samplePin = samplePins.get(entry.key);
        return Boolean(samplePin && verifyPin(samplePin, entry.pin));
      });
      if (hasSamplePin) {
        throw new Error("پایگاه داده با PINهای روستر نمونه مقداردهی شده است؛ production متوقف شد. روستر واقعی را نصب و PINها را با فرایند مدیریتی تغییر دهید.");
      }
    }
    if (process.env.ALLOW_SAMPLE_ROSTER !== "1") {
      const stationPinsFlag = (await db.select().from(settings).where(eq(settings.key, "stationPins_5597_8926_8185_9766")).limit(1))[0];
      if (!stationPinsFlag) {
        const stationPins: Record<string, string> = {
          admin: "5597",
          A: "8926",
          B: "8185",
          C: "9766",
        };
        for (const [k, rawPin] of Object.entries(stationPins)) {
          await db.update(shifts).set({ pin: hashPin(rawPin) }).where(eq(shifts.key, k));
        }
        await db.insert(settings).values({ key: "stationPins_5597_8926_8185_9766", value: true as never }).onConflictDoNothing();
      }
    }
    // Keep the configured provider (Bale or Eitaa); credentials remain local and never leave the server.
    // Repair display-only roster text corrupted by a UTF-8/ANSI PowerShell script mismatch.
    // Keys, roles, PIN hashes, reports, and all operational measurements remain untouched.
    for (const row of await db.select().from(shifts)) {
      const fallbackLabel = row.key === "admin" ? "مدیر سامانه" : `شیفت ${row.key}`;
      const fallbackMember = row.key === "admin" ? "مدیر سامانه" : `اپراتور شیفت ${row.key}`;
      const label = normalizeRosterDisplayText(row.label, fallbackLabel);
      const members = (row.members ?? []).map((member) => normalizeRosterDisplayText(member, fallbackMember));
      if (label !== row.label || JSON.stringify(members) !== JSON.stringify(row.members ?? [])) {
        await db.update(shifts).set({ label, members }).where(eq(shifts.key, row.key));
      }
    }
    return;
  }

  const now = jalaliNow();
  const op = operationalDay();
  const hour = op.hour;
  // داده‌های ساختگی برای نمودار/هشدار فقط در توسعه یا با opt-in صریح؛ production تازه باید خالی بماند.
  const useDemoData = process.env.NODE_ENV !== "production" || process.env.ALLOW_DEMO_DATA === "1";

  // روستر از فایل محلی (واقعی) یا نمونهٔ ساختگی خوانده می‌شود؛ نام و PIN واقعی در کد نیست
  const { roster, source } = resolveRoster();
  console.log(`[seed] shifts roster source: ${source}`);
  await db.insert(shifts).values(
    roster.map((s) => ({
      key: s.key,
      label: s.label,
      role: s.role,
      pin: hashPin(s.pin),
      members: s.members,
    })),
  );

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (value === null || value === undefined) continue;
    await db.insert(settings).values({ key, value: value as never });
  }
  await db.insert(settings).values({ key: "processIntervalsV2StartDay", value: useDemoData ? addDaysToDay(op.day, -5) : op.day });

  await db.insert(equipment).values(
    EQUIPMENT_SEED.map((e) => ({
      tag: e.tag,
      name: e.name,
      category: e.category,
      spec: e.spec ?? "",
      location: e.location ?? "",
      status: e.status ?? "ready",
      isAux: Boolean(e.isAux),
      isMotor: Boolean(e.isMotor),
      safetyCritical: Boolean(e.safetyCritical),
      description: "",
      descriptionAt: "",
      descriptionBy: "",
      updatedAt: now,
    })),
  );

  await db.insert(pmTemplates).values(PM_TEMPLATE_SEED.map((t) => ({ ...t, updatedAt: now })));
  await db.insert(channels).values([
    { key: "daily", provider: "eitaa", chatId: "", token: "", enabled: false },
    { key: "backup", provider: "eitaa", chatId: "", token: "", enabled: false },
  ]);

  const demoProfiles = [
    { state: "on", total: 18220, last: 17850, bearing: 62.4, winding: 68.2, current: 101.2 },
    { state: "on", total: 16480, last: 15580, bearing: 68.9, winding: 74.1, current: 99.4 },
    { state: "on", total: 17502, last: 16102, bearing: 74.8, winding: 87.3, current: 108.9 },
    { state: "on", total: 11360, last: 10900, bearing: 64.1, winding: 71.6, current: 96.8 },
    { state: "off", total: 9210, last: 8500, bearing: 41.2, winding: 44.8, current: 0 },
    { state: "off", total: 8740, last: 8300, bearing: 39.8, winding: 43.2, current: 0 },
    { state: "on", total: 14870, last: 14080, bearing: 66.3, winding: 72.4, current: 103.1 },
    { state: "service", total: 15210, last: 14900, bearing: 48.2, winding: 51.4, current: 0 },
  ];
  const profiles = useDemoData
    ? demoProfiles
    : MOTORS.map(() => ({ state: "unknown", total: 0, last: 0, bearing: 0, winding: 0, current: 0 }));

  await db.insert(motors).values(
    MOTORS.map((m, i) => ({
      tag: m.tag,
      pumpTag: m.pumpTag,
      state: profiles[i].state,
      totalHours: profiles[i].total,
      lastServiceHours: profiles[i].last,
      stateChangedAt: now,
      hoursBase: profiles[i].total,
      baseAt: now,
      baseState: profiles[i].state,
    })),
  );

  if (useDemoData) {
    // ---- نمونه داده‌های چند روز اخیر برای نمودارها ----
    const days = await jelaliSeedDays();
    const processRows: (typeof processReadings.$inferInsert)[] = [];
    const totalRows: (typeof dailyTotals.$inferInsert)[] = [];
    const motorRows: (typeof motorReadings.$inferInsert)[] = [];
    const sampleHours = [6, 12, 18, 0] as const;

    days.forEach((day, di) => {
      PROCESS_PARAMS.forEach((p, pi) => {
        const base =
          p.tag === "PIT-002" ? 20.6 : p.tag === "FIT-001" ? 412 : p.tag === "LT-01" || p.tag === "LT-02" ? 168 : p.tag === "PIT-001" ? 3.4 : 3.8;
        for (let interval = 0; interval < INTERVALS.length; interval += 1) {
          if (di === days.length - 1 && interval > op.intervalIndex) continue;
          if ((di + interval + pi) % 5 === 0 && interval !== op.intervalIndex) continue;
          const noise = (Math.sin((di + 1) * (interval + 2) * 1.7 + pi) + Math.cos(di * 0.9 + pi)) * (base * 0.018);
          processRows.push({
            day,
            intervalIndex: interval,
            tag: p.tag,
            value: Number(padSeedValue(base + noise, 2)),
            shiftKey: ["A", "B", "C"][di % 3],
            recordedAt: `${interval === 3 ? addDaysToDay(day, 1) : day} ${String(sampleHours[interval]).padStart(2, "0")}:05:00`,
            updatedAt: now,
          });
        }
      });
      totalRows.push({
        day,
        value: Number((16800 + di * 190 + Math.sin(di) * 90).toFixed(0)),
        shiftKey: ["A", "B", "C"][di % 3],
        recordedAt: `${day} 06:40:00`,
        updatedAt: now,
      });
    });

    MOTORS.forEach((m, mi) => {
      const p = profiles[mi];
      const params: Record<string, number> = {
        I1: p.current + 1.8,
        I2: p.current - 1.2,
        I3: p.current + 0.4,
        "BRG-P-DE": p.bearing,
        "BRG-P-NDE": p.bearing - 1.6,
        "VIB-P-DE": mi === 2 ? 7.8 : mi === 1 ? 5.2 : 2.4,
        "VIB-P-NDE": mi === 2 ? 6.9 : 2.1,
        "VIB-M-DE": mi === 2 ? 5.4 : 1.9,
        "VIB-M-NDE": mi === 2 ? 4.9 : 1.7,
      };
      for (let t = 1; t <= 10; t += 1) {
        params[`T${t}`] = p.winding - (t > 8 ? 4 : t * 0.8) + (t === 10 ? 0 : 1);
      }
      for (const day of days.slice(-3)) {
        for (let interval = 0; interval < INTERVALS.length; interval += 1) {
          if ((mi + interval) % 3 === 0 && interval !== op.intervalIndex) continue;
          for (const param of MOTOR_PARAMS) {
            const val = params[param.key];
            if (val === undefined) continue;
            const drift = Math.sin((mi + interval) * 1.3) * (param.type === "vib" ? 0.25 : 1.1);
            motorRows.push({
              tag: m.tag,
              day,
              intervalIndex: interval,
              param: param.key,
              value: Number((val + drift).toFixed(2)),
              shiftKey: ["A", "B", "C"][interval % 3],
              recordedAt: `${interval === 3 ? addDaysToDay(day, 1) : day} ${String(sampleHours[interval]).padStart(2, "0")}:12:00`,
              updatedAt: now,
            });
          }
        }
      }
    });

    if (processRows.length) await db.insert(processReadings).values(processRows);
    if (totalRows.length) await db.insert(dailyTotals).values(totalRows);
    if (motorRows.length) await db.insert(motorReadings).values(motorRows);

    await db.insert(operatorNotes).values({
      day: op.day,
      shiftKey: "A",
      text:
        "تیغه‌های صافی خط مکش تمیز شد. سطح روغن یاتاقان پمپ P-05 بررسی و تأیید شد. " +
        "درخواست بازدید فنی از لرزش غیرعادی پمپ P-03 ثبت گردید.",
      updatedAt: now,
    });

    await db.insert(alerts).values([
      {
        at: now,
        day: op.day,
        tag: "M-03",
        param: "T10",
        label: "دمای بدنه",
        value: 87.3,
        severity: "critical",
        message: "M-03 / دمای بدنه = ۸۷.۳ °C — بالاتر از حد بحرانی ۸۰ °C",
        shiftKey: "A",
        seenAt: "",
        actedAt: "",
      },
      {
        at: now,
        day: op.day,
        tag: "M-03",
        param: "VIB-P-DE",
        label: "لرزش پمپ جلو",
        value: 7.8,
        severity: "critical",
        message: "M-03 / لرزش پمپ جلو = ۷.۸ mm/s — بالاتر از حد بحرانی ۷.۱",
        shiftKey: "A",
        seenAt: "",
        actedAt: "",
      },
      {
        at: now,
        day: op.day,
        tag: "M-02",
        param: "VIB-P-DE",
        label: "لرزش پمپ جلو",
        value: 5.2,
        severity: "warning",
        message: "M-02 / لرزش پمپ جلو = ۵.۲ mm/s — بالاتر از حد هشدار ۴.۵",
        shiftKey: "A",
        seenAt: "",
        actedAt: "",
      },
    ]);
  }

  void hour;
  await db.insert(settings).values({ key: "seeded", value: true as never });
  void AUX_TAGS;
  void SAFETY_TAGS;
}
