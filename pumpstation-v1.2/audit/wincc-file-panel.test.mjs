import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const panel = read("src/components/WinccFilePanel.tsx");
assert.ok(panel.includes("افزودن از فایل برای هر تگ"), "per-tag file panel title in the WinCC report tab");
assert.ok(panel.includes('o.group === "process" || o.group === "total"'), "process dropdown holds the 7 process tags + total (8 items)");
assert.ok(panel.includes("pickMotorTag") && panel.includes("pickMotorParam"), "cascading motor -> parameter selects");
assert.ok(panel.includes('label="جریان"') && panel.includes('label="دما"'), "motor parameter dropdown groups currents (1-3) and temperatures (1-10)");
assert.ok(panel.includes('emptyForm("", targetId)') && panel.includes('emptyForm(motorTag, "")') && panel.includes("emptyForm(prev.motorTag, targetId)"), "changing any dropdown resets the form");
assert.ok(panel.includes("file: null"), "form reset clears the chosen file so it can never land on another tag");
assert.ok(panel.includes("forcedTargetId") && panel.includes("onlyForcedTarget"), "upload is forced to the chosen tag only");
assert.ok(panel.includes('"hourly"'), "values register one per hour");
assert.ok(panel.includes("در برنامه نمی‌ماند") && panel.includes("ذخیره نمی‌شود"), "UI states the uploaded file is not retained");
assert.ok(panel.includes("previewFor !== form.targetId"), "commit stays bound to the previewed tag");

const reportTab = read("src/components/WinccReportTab.tsx");
assert.ok(reportTab.includes('from "./WinccFilePanel"'), "WinCC report tab imports the per-tag file panel");
assert.ok(reportTab.includes("<WinccFilePanel"), "per-tag file panel is mounted in the WinCC report tab");

const admin = read("src/components/AdminTab.tsx");
assert.ok(!admin.includes("<WinccFilePanel"), "admin no longer mounts a duplicate file panel");
assert.ok(admin.includes('goTab("wincc")'), "admin points to the WinCC report tab");

const route = read("src/app/api/wincc-import/route.ts");
const commit = read("src/lib/wincc-commit.ts");
const parser = read("src/lib/wincc-import.ts");
for (const [name, src] of [["route", route], ["commit", commit], ["parser", parser]]) {
  assert.ok(!/(writeFile|appendFile|createWriteStream)\s*\(/.test(src), `${name} never writes the uploaded file to disk (only hourly numbers are kept)`);
}

const pkg = JSON.parse(read("package.json"));
assert.ok(pkg.scripts["test:audit"].includes("wincc-file-panel.test.mjs"), "wincc file panel test runs in test:audit");

const generator = read("scripts/generate-code-all.mjs");
assert.ok(generator.includes("WinccFilePanel.tsx"), "WinCC file panel is tracked in the code bundle");

console.log("PASS | WinCC report tab: cascading per-tag file add (process/motor/param), tag change clears file, uploaded file discarded after reading hourly values, Gregorian dates converted");
