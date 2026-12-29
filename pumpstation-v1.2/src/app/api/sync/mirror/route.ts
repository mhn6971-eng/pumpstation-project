import { and, asc, desc, eq, gte } from "drizzle-orm";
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
import { ensureSeed, getAllSettings } from "@/db/seed";
import { getSessionUser } from "@/lib/auth";
import { centralSessionFor, clearCentralSession, peerCentralSessionFor, clearPeerCentralSession } from "@/lib/central-session";
import { addDaysToDay, operationalDay } from "@/lib/jalali";
import { peerFetch } from "@/lib/peer-fetch";
import { parseConfiguredPeerAddress, peerAddressFor, selfRole } from "@/lib/peer-target";
import { withSyncPullGate } from "@/lib/sync-pull-gate";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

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

function isSafeMirrorSettingKey(key: string): boolean {
  return SAFE_SETTING_KEYS.has(key) || key.startsWith("shiftMembers:") || key.startsWith("shiftPerson:");
}

type MirrorPayload = {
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

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });

  await ensureSeed();
  const op = operationalDay();
  const sinceDay = addDaysToDay(op.day, -90);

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
    db.select().from(alerts).orderBy(desc(alerts.id)).limit(1000),
    db.select().from(motorServices).orderBy(desc(motorServices.id)).limit(1000),
    db.select().from(meggerTests).orderBy(desc(meggerTests.id)).limit(1000),
    db.select().from(oilChanges).orderBy(desc(oilChanges.id)).limit(1000),
    db.select().from(equipmentReports).orderBy(desc(equipmentReports.id)).limit(1000),
    db.select().from(pmTemplates),
    db.select().from(pmRecords).orderBy(desc(pmRecords.id)).limit(1000),
    db.select().from(problems).orderBy(desc(problems.id)).limit(1000),
    db.select().from(reports).orderBy(desc(reports.id)).limit(500),
    db.select().from(motorStateLogs).orderBy(asc(motorStateLogs.at), asc(motorStateLogs.id)),
  ]);

  const payload: MirrorPayload = {
    version: APP_VERSION,
    sinceDay,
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

  return Response.json({ ok: true, mirror: payload });
}

export async function POST() {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "ابتدا وارد سیستم شوید" }, { status: 401 });

  // Bidirectional mirror pull: each node fetches the peer's payload with its
  // own peer session and upserts it locally, exclusively vs local writes.
  return withSyncPullGate(async () => {
    await ensureSeed();
    const role = selfRole();
    const cfg = await getAllSettings();
    const target = parseConfiguredPeerAddress(peerAddressFor(role, cfg));
    if (!target) {
      return Response.json({ ok: false, error: "نشانی سیستم مقابل تنظیم نشده است" }, { status: 400 });
    }
    const session = role === "secondary" ? centralSessionFor(user.key) : peerCentralSessionFor(user.key);
    if (!session) {
      return Response.json({ ok: false, needsAuth: true, error: "نشست سیستم مقابل آماده نیست" }, { status: 401 });
    }

    let response;
    try {
      response = await peerFetch(new URL("/api/sync/mirror", target), {
        method: "GET",
        timeoutMs: 25_000,
        headers: { cookie: session.cookie },
        expectedFingerprint: cfg.peerTlsFingerprint,
      });
    } catch {
      return Response.json({ ok: false, transient: true, error: "دسترسی به سیستم اصلی برقرار نشد" }, { status: 502 });
    }

    if (response.status === 401 || response.status === 403) {
      if (role === "secondary") clearCentralSession(user.key); else clearPeerCentralSession(user.key);
      return Response.json({ ok: false, needsAuth: true, error: "نشست سیستم مقابل منقضی شد" }, { status: 401 });
    }
    if (!response.ok) {
      return Response.json({ ok: false, transient: true, error: "دریافت داده‌ها از سیستم مقابل ناموفق بود" }, { status: 502 });
    }

    const body = (await response.json()) as { ok?: boolean; mirror?: MirrorPayload };
    if (!body?.ok || !body.mirror || body.mirror.version !== APP_VERSION) {
      return Response.json({ ok: false, error: "نسخه یا ساختار دادهٔ سیستم مقابل هم‌خوان نیست" }, { status: 409 });
    }
    const mirror = body.mirror;

    await db.transaction(async (tx) => {
      for (const s of mirror.shifts) {
        await tx
          .update(shifts)
          .set({ label: s.label, members: s.members })
          .where(eq(shifts.key, s.key));
      }

      for (const st of mirror.settings) {
        if (!isSafeMirrorSettingKey(st.key)) continue;
        await tx
          .insert(settings)
          .values({ key: st.key, value: st.value as never })
          .onConflictDoUpdate({ target: settings.key, set: { value: st.value as never } });
      }

      for (const eqRow of mirror.equipment) {
        await tx
          .insert(equipment)
          .values({
            tag: eqRow.tag,
            name: eqRow.name,
            category: eqRow.category,
            spec: eqRow.spec,
            plate: eqRow.plate,
            partNumbers: eqRow.partNumbers,
            location: eqRow.location,
            status: eqRow.status,
            isAux: eqRow.isAux,
            isMotor: eqRow.isMotor,
            safetyCritical: eqRow.safetyCritical,
            description: eqRow.description,
            descriptionAt: eqRow.descriptionAt,
            descriptionBy: eqRow.descriptionBy,
            deletedAt: eqRow.deletedAt,
            updatedAt: eqRow.updatedAt,
          })
          .onConflictDoUpdate({
            target: equipment.tag,
            set: {
              name: eqRow.name,
              category: eqRow.category,
              spec: eqRow.spec,
              plate: eqRow.plate,
              partNumbers: eqRow.partNumbers,
              location: eqRow.location,
              status: eqRow.status,
              isAux: eqRow.isAux,
              isMotor: eqRow.isMotor,
              safetyCritical: eqRow.safetyCritical,
              description: eqRow.description,
              descriptionAt: eqRow.descriptionAt,
              descriptionBy: eqRow.descriptionBy,
              deletedAt: eqRow.deletedAt,
              updatedAt: eqRow.updatedAt,
            },
          });
      }

      for (const m of mirror.motors) {
        await tx
          .insert(motors)
          .values({
            tag: m.tag,
            pumpTag: m.pumpTag,
            state: m.state,
            totalHours: m.totalHours,
            lastServiceHours: m.lastServiceHours,
            stateChangedAt: m.stateChangedAt,
            hoursBase: m.hoursBase ?? m.totalHours,
            baseAt: m.baseAt || m.stateChangedAt,
            baseState: m.baseState || m.state,
          })
          .onConflictDoUpdate({
            target: motors.tag,
            set: {
              pumpTag: m.pumpTag,
              state: m.state,
              totalHours: m.totalHours,
              lastServiceHours: m.lastServiceHours,
              stateChangedAt: m.stateChangedAt,
              hoursBase: m.hoursBase ?? m.totalHours,
              baseAt: m.baseAt || m.stateChangedAt,
              baseState: m.baseState || m.state,
            },
          });
      }

      const existingLogKeys = new Set(
        (await tx.select({ tag: motorStateLogs.tag, at: motorStateLogs.at, fromState: motorStateLogs.fromState, toState: motorStateLogs.toState }).from(motorStateLogs))
          .map((r) => `${r.tag}|${r.at}|${r.fromState}|${r.toState}`),
      );
      const missingStateLogs = (mirror.motorStateLogs ?? []).filter((r) => !existingLogKeys.has(`${r.tag}|${r.at}|${r.fromState}|${r.toState}`));
      for (let i = 0; i < missingStateLogs.length; i += 200) {
        const chunk = missingStateLogs.slice(i, i + 200).map((r) => ({ tag: r.tag, fromState: r.fromState, toState: r.toState, at: r.at, shiftKey: r.shiftKey }));
        if (chunk.length) await tx.insert(motorStateLogs).values(chunk);
      }

      for (const row of mirror.processReadings) {
        await tx
          .insert(processReadings)
          .values({
            day: row.day,
            intervalIndex: row.intervalIndex,
            tag: row.tag,
            value: row.value,
            shiftKey: row.shiftKey,
            recordedAt: row.recordedAt,
            updatedAt: row.updatedAt,
          })
          .onConflictDoUpdate({
            target: [processReadings.day, processReadings.intervalIndex, processReadings.tag],
            set: {
              value: row.value,
              shiftKey: row.shiftKey,
              recordedAt: row.recordedAt,
              updatedAt: row.updatedAt,
            },
          });
      }

      for (const row of mirror.dailyTotals) {
        await tx
          .insert(dailyTotals)
          .values({
            day: row.day,
            value: row.value,
            shiftKey: row.shiftKey,
            recordedAt: row.recordedAt,
            updatedAt: row.updatedAt,
          })
          .onConflictDoUpdate({
            target: dailyTotals.day,
            set: {
              value: row.value,
              shiftKey: row.shiftKey,
              recordedAt: row.recordedAt,
              updatedAt: row.updatedAt,
            },
          });
      }

      for (const row of mirror.motorReadings) {
        await tx
          .insert(motorReadings)
          .values({
            tag: row.tag,
            day: row.day,
            intervalIndex: row.intervalIndex,
            param: row.param,
            value: row.value,
            shiftKey: row.shiftKey,
            recordedAt: row.recordedAt,
            updatedAt: row.updatedAt,
          })
          .onConflictDoUpdate({
            target: [motorReadings.tag, motorReadings.day, motorReadings.intervalIndex, motorReadings.param],
            set: {
              value: row.value,
              shiftKey: row.shiftKey,
              recordedAt: row.recordedAt,
              updatedAt: row.updatedAt,
            },
          });
      }

      for (const note of mirror.operatorNotes) {
        const existing = await tx.select({ id: operatorNotes.id }).from(operatorNotes).where(eq(operatorNotes.day, note.day)).limit(1);
        if (existing[0]) {
          await tx
            .update(operatorNotes)
            .set({ text: note.text, shiftKey: note.shiftKey, updatedAt: note.updatedAt })
            .where(eq(operatorNotes.id, existing[0].id));
        } else {
          await tx.insert(operatorNotes).values({
            day: note.day,
            shiftKey: note.shiftKey,
            text: note.text,
            updatedAt: note.updatedAt,
          });
        }
      }

      for (const a of [...mirror.alerts].reverse()) {
        const exact = await tx
          .select({ id: alerts.id })
          .from(alerts)
          .where(and(eq(alerts.tag, a.tag), eq(alerts.param, a.param), eq(alerts.day, a.day), eq(alerts.at, a.at)))
          .limit(1);
        if (exact[0]) {
          await tx
            .update(alerts)
            .set({
              value: a.value,
              severity: a.severity,
              message: a.message,
              seenAt: a.seenAt,
              actedAt: a.actedAt,
              seenShift: a.seenShift,
              actedShift: a.actedShift,
              resolvedAt: a.resolvedAt,
            })
            .where(eq(alerts.id, exact[0].id));
          continue;
        }
        // Respect partial unique index alerts_open_cell_uq when an open alert already exists for (tag, param, day)
        const openLocal = await tx
          .select({ id: alerts.id })
          .from(alerts)
          .where(and(eq(alerts.tag, a.tag), eq(alerts.param, a.param), eq(alerts.day, a.day), eq(alerts.actedAt, ""), eq(alerts.resolvedAt, "")))
          .limit(1);
        if (openLocal[0]) {
          await tx
            .update(alerts)
            .set({
              at: a.at,
              value: a.value,
              severity: a.severity,
              message: a.message,
              seenAt: a.seenAt,
              actedAt: a.actedAt,
              seenShift: a.seenShift,
              actedShift: a.actedShift,
              resolvedAt: a.resolvedAt,
            })
            .where(eq(alerts.id, openLocal[0].id));
          continue;
        }
        await tx.insert(alerts).values({
          at: a.at,
          day: a.day,
          tag: a.tag,
          param: a.param,
          label: a.label,
          value: a.value,
          severity: a.severity,
          message: a.message,
          shiftKey: a.shiftKey,
          seenAt: a.seenAt,
          actedAt: a.actedAt,
          seenShift: a.seenShift,
          actedShift: a.actedShift,
          resolvedAt: a.resolvedAt,
        });
      }

      for (const s of [...mirror.motorServices].reverse()) {
        const exists = await tx
          .select({ id: motorServices.id })
          .from(motorServices)
          .where(and(eq(motorServices.tag, s.tag), eq(motorServices.day, s.day), eq(motorServices.hours, s.hours), eq(motorServices.shiftKey, s.shiftKey)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(motorServices).values({
            tag: s.tag,
            day: s.day,
            hours: s.hours,
            workers: s.workers,
            note: s.note,
            brush: s.brush,
            at: s.at,
            shiftKey: s.shiftKey,
            shiftLabel: s.shiftLabel,
            serviceKind: s.serviceKind,
            reportId: s.reportId,
          });
        }
      }

      for (const m of [...mirror.meggerTests].reverse()) {
        const exists = await tx
          .select({ id: meggerTests.id })
          .from(meggerTests)
          .where(and(eq(meggerTests.tag, m.tag), eq(meggerTests.day, m.day), eq(meggerTests.shiftKey, m.shiftKey), eq(meggerTests.testVoltage, m.testVoltage)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(meggerTests).values({
            tag: m.tag,
            day: m.day,
            statorU: m.statorU,
            statorV: m.statorV,
            statorW: m.statorW,
            rotorU: m.rotorU,
            rotorV: m.rotorV,
            rotorW: m.rotorW,
            windingTemp: m.windingTemp,
            pi: m.pi,
            testVoltage: m.testVoltage,
            testVoltageRotor: m.testVoltageRotor,
            piStatorU: m.piStatorU,
            piStatorV: m.piStatorV,
            piStatorW: m.piStatorW,
            piRotor: m.piRotor,
            statorU30: m.statorU30 ?? null,
            statorV30: m.statorV30 ?? null,
            statorW30: m.statorW30 ?? null,
            rotorU30: m.rotorU30 ?? null,
            rotorV30: m.rotorV30 ?? null,
            rotorW30: m.rotorW30 ?? null,
            statorU30Unit: m.statorU30Unit ?? "MΩ",
            statorU60Unit: m.statorU60Unit ?? m.unit ?? "MΩ",
            statorV30Unit: m.statorV30Unit ?? "MΩ",
            statorV60Unit: m.statorV60Unit ?? m.unit ?? "MΩ",
            statorW30Unit: m.statorW30Unit ?? "MΩ",
            statorW60Unit: m.statorW60Unit ?? m.unit ?? "MΩ",
            rotorU30Unit: m.rotorU30Unit ?? "MΩ",
            rotorU60Unit: m.rotorU60Unit ?? m.unit ?? "MΩ",
            rotorV30Unit: m.rotorV30Unit ?? "MΩ",
            rotorV60Unit: m.rotorV60Unit ?? m.unit ?? "MΩ",
            rotorW30Unit: m.rotorW30Unit ?? "MΩ",
            rotorW60Unit: m.rotorW60Unit ?? m.unit ?? "MΩ",
            statorUDar: m.statorUDar ?? null,
            statorVDar: m.statorVDar ?? null,
            statorWDar: m.statorWDar ?? null,
            rotorUDar: m.rotorUDar ?? null,
            rotorVDar: m.rotorVDar ?? null,
            rotorWDar: m.rotorWDar ?? null,
            statorUCapNf: m.statorUCapNf ?? null,
            statorVCapNf: m.statorVCapNf ?? null,
            statorWCapNf: m.statorWCapNf ?? null,
            rotorUCapNf: m.rotorUCapNf ?? null,
            rotorVCapNf: m.rotorVCapNf ?? null,
            rotorWCapNf: m.rotorWCapNf ?? null,
            humidity: m.humidity ?? null,
            statorU10: m.statorU10 ?? null,
            statorV10: m.statorV10 ?? null,
            statorW10: m.statorW10 ?? null,
            rotorU10: m.rotorU10 ?? null,
            rotorV10: m.rotorV10 ?? null,
            rotorW10: m.rotorW10 ?? null,
            statorU10Unit: m.statorU10Unit ?? "MΩ",
            statorV10Unit: m.statorV10Unit ?? "MΩ",
            statorW10Unit: m.statorW10Unit ?? "MΩ",
            rotorU10Unit: m.rotorU10Unit ?? "MΩ",
            rotorV10Unit: m.rotorV10Unit ?? "MΩ",
            rotorW10Unit: m.rotorW10Unit ?? "MΩ",
            piRotorV: m.piRotorV ?? null,
            piRotorW: m.piRotorW ?? null,
            unit: m.unit,
            workers: m.workers,
            note: m.note,
            at: m.at,
            shiftKey: m.shiftKey,
          });
        }
      }

      for (const o of [...mirror.oilChanges].reverse()) {
        const exists = await tx
          .select({ id: oilChanges.id })
          .from(oilChanges)
          .where(and(eq(oilChanges.tag, o.tag), eq(oilChanges.day, o.day), eq(oilChanges.hours, o.hours), eq(oilChanges.shiftKey, o.shiftKey)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(oilChanges).values({
            tag: o.tag,
            day: o.day,
            hours: o.hours,
            note: o.note,
            at: o.at,
            shiftKey: o.shiftKey,
          });
        }
      }

      for (const er of [...mirror.equipmentReports].reverse()) {
        const exists = await tx
          .select({ id: equipmentReports.id })
          .from(equipmentReports)
          .where(and(eq(equipmentReports.tag, er.tag), eq(equipmentReports.kind, er.kind), eq(equipmentReports.reason, er.reason), eq(equipmentReports.shiftKey, er.shiftKey)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(equipmentReports).values({
            tag: er.tag,
            kind: er.kind,
            reason: er.reason,
            operator: er.operator,
            shiftKey: er.shiftKey,
            at: er.at,
          });
        }
      }

      for (const pt of mirror.pmTemplates) {
        const exists = await tx
          .select({ id: pmTemplates.id })
          .from(pmTemplates)
          .where(and(eq(pmTemplates.category, pt.category), eq(pmTemplates.name, pt.name)))
          .limit(1);
        if (exists[0]) {
          await tx.update(pmTemplates).set({ items: pt.items, updatedAt: pt.updatedAt }).where(eq(pmTemplates.id, exists[0].id));
        } else {
          await tx.insert(pmTemplates).values({ category: pt.category, name: pt.name, items: pt.items, updatedAt: pt.updatedAt });
        }
      }

      for (const pr of [...mirror.pmRecords].reverse()) {
        const exists = await tx
          .select({ id: pmRecords.id })
          .from(pmRecords)
          .where(and(eq(pmRecords.tag, pr.tag), eq(pmRecords.day, pr.day), eq(pmRecords.templateName, pr.templateName), eq(pmRecords.stage, pr.stage), eq(pmRecords.shiftKey, pr.shiftKey)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(pmRecords).values({
            tag: pr.tag,
            templateName: pr.templateName,
            stage: pr.stage,
            results: pr.results,
            workers: pr.workers,
            note: pr.note,
            day: pr.day,
            at: pr.at,
            shiftKey: pr.shiftKey,
          });
        }
      }

      for (const p of [...mirror.problems].reverse()) {
        const exists = await tx
          .select({ id: problems.id })
          .from(problems)
          .where(and(eq(problems.shiftKey, p.shiftKey), eq(problems.text, p.text)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(problems).values({ at: p.at, shiftKey: p.shiftKey, text: p.text, internal: p.internal });
        }
      }

      for (const rep of [...mirror.reports].reverse()) {
        const exists = await tx
          .select({ id: reports.id })
          .from(reports)
          .where(and(eq(reports.kind, rep.kind), eq(reports.day, rep.day), eq(reports.title, rep.title), eq(reports.shiftKey, rep.shiftKey)))
          .limit(1);
        if (!exists[0]) {
          await tx.insert(reports).values({
            kind: rep.kind,
            title: rep.title,
            day: rep.day,
            shiftKey: rep.shiftKey,
            operators: rep.operators,
            createdAt: rep.createdAt,
            payload: rep.payload,
          });
        }
      }
    });

    return Response.json({ ok: true, syncMode: role === "primary" ? "pull" : "mirror", syncedAt: new Date().toISOString() });
  });
}
