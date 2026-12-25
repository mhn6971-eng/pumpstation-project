import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SETTINGS } from "../src/lib/domain.ts";
import { parseManualReport, reportLines, serializeManualReport } from "../src/lib/manual-report.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const legacy = "تیغه‌های صافی تمیز شد؛ لرزش غیرعادی پمپ مشاهده شد.";
assert.deepEqual(parseManualReport(legacy), { operations: legacy, failures: "" });
console.log("PASS | manual report | legacy text remains visible as operations");

const fields = {
  operations: "روغن‌کاری یاتاقان پمپ P-03 انجام شد.",
  failures: "لرزش غیرعادی پمپ P-05؛ بازدید فنی لازم است.",
};
assert.deepEqual(parseManualReport(serializeManualReport(fields)), fields);
console.log("PASS | manual report | operations and failure notice round-trip separately");

const malformed = "[[PUMPSTATION_MANUAL_REPORT_V1]]\nnot-json";
assert.deepEqual(parseManualReport(malformed), { operations: malformed, failures: "" });
console.log("PASS | manual report | malformed marker does not discard old text");

const checks = ["10000001", "01000000", "00000000", "00000000", "00000000", "00000000", "00000000", "00000000"];
assert.deepEqual(parseManualReport(serializeManualReport({ ...fields, checks })), { ...fields, checks });
console.log("PASS | manual report | inspection marks round-trip");

const dashboard = readFileSync(path.join(root, "src/components/Dashboard.tsx"), "utf8");
assert.doesNotMatch(dashboard, /اعلام خرابی/);
assert.match(dashboard, /manual-report-grid/);
assert.match(dashboard, /شرح عملیات انجام‌شده/);
assert.match(dashboard, /چک لیست روزانه موتور و پمپ های اصلی/);

const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");
assert.match(css, /--m-hood-top:/);
assert.match(css, /--m-hood-front:/);
assert.match(css, /--m-mid:/);
assert.equal(DEFAULT_SETTINGS.serviceInterval, 1000);
assert.equal(reportLines("خط یک\nخط دو\r\nخط سه"), "خط یک\nخط دو\nخط سه");
assert.doesNotMatch(css, /body:has\(\.motor-hours-report\)\s*\*\s*\{\s*visibility:\s*hidden/);
console.log("PASS | dashboard checklist placement, preserved line breaks, fixed motor-hours print, motor silver palette, and 1000h default service interval");
