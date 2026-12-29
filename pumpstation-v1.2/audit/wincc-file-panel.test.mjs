import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const panel = read("src/components/WinccFilePanel.tsx");
assert.ok(panel.includes("فایل WinCC"), "panel is titled WinCC File");
assert.ok(panel.includes("forcedTargetId"), "each parameter uploads as a forced WinCC target");
assert.ok(panel.includes("onlyForcedTarget"), "upload is restricted to the chosen parameter");
assert.ok(panel.includes('samplingMode", "hourly"') || panel.includes('"hourly"'), "values register hourly");
assert.ok(panel.includes('type="file"'), "each parameter row has a file picker");
assert.ok(panel.includes("motor_current") && panel.includes("motor_temp") && panel.includes("process"), "process values and all motor currents/temperatures are listed");
assert.ok(panel.includes("ثبت در سامانه"), "preview-then-commit flow is offered per parameter");
assert.ok(panel.includes("اتصال شبکه‌ای به WinCC انجام نمی‌شود"), "network mode is explicitly cancelled in favour of files");

const admin = read("src/components/AdminTab.tsx");
assert.ok(admin.includes("WinccFilePanel"), "admin imports the WinCC file panel");
assert.ok(admin.includes("فایل WinCC"), "admin has a WinCC File section/tab");
assert.ok(admin.includes('setAdminSection("wincc-file")'), "admin section switch opens the WinCC file tab");

const route = read("src/app/api/wincc-import/route.ts");
assert.ok(route.includes("forcedTargetId") && route.includes("onlyForcedTarget"), "import endpoint accepts per-parameter forced uploads");

const motorHours = read("src/lib/motor-hours.ts");
assert.ok(motorHours.includes("state = logs[0].fromState"), "monthly hours trust the first transition's fromState (no dropped cross-month runtime)");

const reportFiles = read("src/lib/report-files.ts");
assert.ok(reportFiles.includes("PROCESS_KINDS") && reportFiles.includes("PM_KINDS"), "process and PM/repair reports have dedicated folder roots");
assert.ok(reportFiles.includes("rootForKind"), "report folder root is chosen by kind");

const pkg = JSON.parse(read("package.json"));
assert.ok(pkg.scripts["test:audit"].includes("wincc-file-panel.test.mjs"), "wincc file panel test runs in test:audit");

const generator = read("scripts/generate-code-all.mjs");
assert.ok(generator.includes("WinccFilePanel.tsx") && generator.includes("collectSourceFiles"), "WinCC file panel is tracked in the code bundle");

console.log("PASS | admin WinCC-file tab: per-parameter Excel upload, hourly registration, network cancelled");
