import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { preserveProcessIntervalsStartDay } from "../src/lib/restore-schedule-marker.ts";

const marker = (value) => ({ key: "processIntervalsV2StartDay", value });
const localSettings = [
  { key: "serviceInterval", value: 3000 },
  marker("1405/08/13"),
];
const oldBackupSettings = [
  { key: "serviceInterval", value: 2500 },
  marker("1405/08/01"),
  { key: "system1Address", value: "10.0.0.1" },
];

const restored = preserveProcessIntervalsStartDay(oldBackupSettings, localSettings);
assert.equal(restored.find((row) => row.key === "processIntervalsV2StartDay")?.value, "1405/08/13", "an older backup cannot move the schedule cutover backwards");
assert.equal(restored.find((row) => row.key === "serviceInterval")?.value, 2500, "ordinary settings still come from the selected backup");
assert.equal(restored.find((row) => row.key === "system1Address")?.value, "10.0.0.1", "unrelated backup settings are retained");
assert.equal(restored.filter((row) => row.key === "processIntervalsV2StartDay").length, 1, "only one cutover marker remains");

const backupWithoutMarker = [{ key: "serviceInterval", value: 2500 }];
assert.equal(preserveProcessIntervalsStartDay(backupWithoutMarker, localSettings).find((row) => row.key === "processIntervalsV2StartDay")?.value, "1405/08/13", "a marker missing from an old backup is still preserved");
assert.equal(preserveProcessIntervalsStartDay(oldBackupSettings, []).find((row) => row.key === "processIntervalsV2StartDay")?.value, "1405/08/01", "a fresh destination can inherit the backup marker");

const bundleSource = await readFile(new URL("../src/lib/backup-bundle.ts", import.meta.url), "utf8");
const selectedSource = await readFile(new URL("../src/lib/selected-backup.ts", import.meta.url), "utf8");
const legacyRestoreSource = await readFile(new URL("../src/lib/backup.ts", import.meta.url), "utf8");
const pgImportSource = await readFile(new URL("../scripts/pg-import-json.mjs", import.meta.url), "utf8");
const syncPullSource = await readFile(new URL("../src/app/api/sync/pull/route.ts", import.meta.url), "utf8");
const dashboardSource = await readFile(new URL("../src/components/Dashboard.tsx", import.meta.url), "utf8");
assert.match(bundleSource, /localScheduleMarker[\s\S]*?isProcessIntervalsStartDay\(original\)[\s\S]*?tx\.insert\(settings\)\.values\(localScheduleMarker\)/, "full-bundle restore preserves the destination cutover marker");
assert.match(selectedSource, /settings:\s*preserveProcessIntervalsStartDay\(snapshot\.settings, current\.settings\)/, "JSON restore preserves the destination cutover marker");
assert.match(legacyRestoreSource, /preserveProcessIntervalsStartDay\(snapshot\.settings, \[localMarker\]\)/, "legacy table restore preserves the destination cutover marker");
assert.match(pgImportSource, /localScheduleMarker[\s\S]*?rows\.filter\(\(row\) => row\?\.key !== "processIntervalsV2StartDay"\)/, "PostgreSQL JSON import preserves an initialized destination marker");
assert.doesNotMatch(syncPullSource, /status: 410/, "pull endpoint is enabled for bidirectional sync (1.4.68)");
assert.match(syncPullSource, /from "\.\.\/mirror\/route"/, "pull delegates to the bidirectional mirror-pull handler");
assert.doesNotMatch(syncPullSource, /restoreBackupBundle|fetch\(/, "the pull endpoint cannot restore or retrieve a primary bundle");
const selectedRouteSource = await readFile(new URL("../src/app/api/backups/selected/route.ts", import.meta.url), "utf8");
const actionsRouteSource = await readFile(new URL("../src/app/api/actions/route.ts", import.meta.url), "utf8");
const appShellSource = await readFile(new URL("../src/components/AppShell.tsx", import.meta.url), "utf8");
const adminTabSource = await readFile(new URL("../src/components/AdminTab.tsx", import.meta.url), "utf8");
const syncPushSource = await readFile(new URL("../src/app/api/sync/push/route.ts", import.meta.url), "utf8");
assert.match(selectedRouteSource, /mode === "restore"[\s\S]*?restoreSelected\(snapshot\)/, "local JSON backup restore remains available on both node roles");
assert.doesNotMatch(selectedRouteSource, /PUMPSTATION_NODE_ROLE === "secondary" && mode === "restore"/, "local backup restore is not arbitrarily restricted on the secondary");
assert.match(actionsRouteSource, /case "backup\.bundle\.restore"[\s\S]*?restoreBackupBundle\(/, "local recovery bundle restore remains available on both node roles");
assert.match(appShellSource, /fetch\("\/api\/sync\/push"/, "secondary client continues submitting outbox events to the primary");
assert.match(syncPushSource, /withSyncActionGate/, "secondary-to-primary push endpoint remains available");
assert.match(adminTabSource, /<BackupInspection \/>[\s\S]*?<RecoveryBundlesPanel/, "backup and local restore panels remain in the shared admin UI on both nodes");
assert.doesNotMatch(dashboardSource, /confirmRepeatedValues/, "equal measurements in distinct time slots do not block registration");
assert.match(dashboardSource, /تکرار یک عدد واقعی در دو ساعت متفاوت مجاز است/, "the UI explains that same readings across time slots are valid");

console.log("PASS | restore paths preserve local cutover metadata; bidirectional mirror pull delegates safely; outbox push remains; repeated measurements are allowed");
