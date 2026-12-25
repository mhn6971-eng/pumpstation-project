import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluatePeriodicMotorReminders } from "../src/lib/periodic-alert-rules.ts";

const eval1 = evaluatePeriodicMotorReminders(
  [
    { tag: "M-06", pumpTag: "P-06", state: "on", lastMeggerDay: "—", lastVibrationDay: "—" },
    { tag: "M-01", pumpTag: "P-01", state: "off", lastMeggerDay: "—", lastVibrationDay: "—" },
    { tag: "M-02", pumpTag: "P-02", state: "on", lastMeggerDay: "1405/08/01", lastVibrationDay: "1405/09/01" },
  ],
  "1405/09/12",
  12,
);

const find = (tag, param) => eval1.find((x) => x.tag === tag && x.param === param);

assert.equal(find("M-06", "MEGGER_DUE")?.due, true, "on motor with missing megger is due");
assert(find("M-06", "MEGGER_DUE")?.message.includes("P-06"));
assert.equal(find("M-06", "VIB_DUE")?.due, true, "on motor with missing vibration is due");
assert(find("M-06", "VIB_DUE")?.message.includes("P-06"));

assert.equal(find("M-01", "MEGGER_DUE")?.due, false, "off motor does not raise megger reminder");
assert.equal(find("M-01", "VIB_DUE")?.due, false, "off motor does not raise vibration reminder");

assert.equal(find("M-02", "MEGGER_DUE")?.due, false, "recent megger within interval is not due");
assert.equal(find("M-02", "VIB_DUE")?.due, false, "recent vibration within 31 days is not due");

const evalOld = evaluatePeriodicMotorReminders(
  [{ tag: "M-03", pumpTag: "P-03", state: "on", lastMeggerDay: "1404/09/01", lastVibrationDay: "1405/08/01" }],
  "1405/09/12",
  12,
);
assert.equal(evalOld.find((x) => x.param === "MEGGER_DUE")?.due, true, "12-month-old megger is due");
assert.equal(evalOld.find((x) => x.param === "VIB_DUE")?.due, true, "41-day-old vibration is due");

const dashboardSrc = await readFile(new URL("../src/components/Dashboard.tsx", import.meta.url), "utf8");
const alertsTabSrc = await readFile(new URL("../src/components/AlertsTab.tsx", import.meta.url), "utf8");
const stateSrc = await readFile(new URL("../src/lib/state.ts", import.meta.url), "utf8");

assert(stateSrc.includes("syncPeriodicMotorAlerts"), "state.ts syncs periodic motor alerts into alerts table");
assert(dashboardSrc.includes("!a.seenAt && !a.actedAt && !a.resolvedAt"), "Dashboard hides seen periodic alerts");
assert(dashboardSrc.includes('act("alert.ack", { id: a.id, kind: "seen" })'), "Dashboard offers seen button");
assert(alertsTabSrc.includes("!a.actedAt && !a.resolvedAt"), "AlertsTab retains seen periodic alerts");
assert(alertsTabSrc.includes("MEGGER_DUE") && alertsTabSrc.includes("VIB_DUE"), "AlertsTab supports periodic follow-up");

console.log("PASS: periodic megger/vibration alerts support Seen and move to Alerts tab");
