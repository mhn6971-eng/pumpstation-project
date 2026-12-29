import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const readRepo = (rel) => readFileSync(path.join(root, "..", rel), "utf8");

// --- functional: canonical roots derive from one data root on both systems ---
for (const key of ["REPORTS_DIR", "PROCESS_REPORT_DIR", "PM_REPORT_DIR", "BACKUP_DIR", "PUMPSTATION_DATA_ROOT"]) delete process.env[key];
process.env.PUMPSTATION_DATA_DIR = "/tmp/sim-data/Pumpstation-Data";
const layout = await import("../src/lib/storage-layout.ts");
assert.equal(layout.DATA_ROOT, "/tmp/sim-data/Pumpstation-Data");
assert.equal(layout.REPORTS_DIR, "/tmp/sim-data/Pumpstation-Data/Reports");
assert.equal(layout.PROCESS_REPORTS_DIR, "/tmp/sim-data/Pumpstation-Data/Process-Reports");
assert.equal(layout.PM_REPORTS_DIR, "/tmp/sim-data/Pumpstation-Data/PM-Reports");
assert.equal(layout.BACKUPS_DIR, "/tmp/sim-data/Pumpstation-Data/Backups");
assert.equal(layout.jalaliDateFolder("1405/10/04"), "1405-10-04");
assert.equal(layout.jalaliDateFolder("04/10/1405"), "1405-10-04");
assert.match(layout.jalaliDateFolder("bad/day"), /^bad-day$/);
console.log("PASS | one canonical data root: Reports / Process-Reports / PM-Reports / Backups, jalali date folders");

// --- official reports: date folder + own folder per report + PDF + metadata ---
const reportFiles = read("src/lib/report-files.ts");
assert.ok(reportFiles.includes("گزارش.pdf"), "report folder must contain a PDF file");
assert.ok(reportFiles.includes("await mkdir(candidate"), "report folder is created inside the jalali date folder");
assert.ok(reportFiles.includes("root, dateFolder, folderName"), "reports live under <root>/<jalali-date>/<report folder>");
assert.ok(reportFiles.includes("rootForKind") && reportFiles.includes("PROCESS_KINDS") && reportFiles.includes("PM_KINDS"), "process reports use Process-Reports and PM/repair reports use PM-Reports");
assert.ok(reportFiles.includes("repair_request"), "repair reports get their own titled folder prefix");
assert.ok(reportFiles.includes("pdfReady"), "folder index tracks PDF readiness so missing PDFs are generated");
assert.ok(reportFiles.includes("renderHtmlToPdf"), "report PDF is generated server-side from the same HTML");
assert.ok(reportFiles.includes("LEGACY_REPORTS_DIRS"), "legacy report folders remain indexed");
assert.ok(reportFiles.includes("getReportFolderPdf"), "PDF accessor exists");
assert.ok(reportFiles.includes("مشخصات.json"), "per-report metadata sidecar remains");

const reportRoute = read("src/app/api/report-files/[id]/route.ts");
assert.ok(reportRoute.includes('searchParams.get("format") === "pdf"'), "report route serves PDF via ?format=pdf");
assert.ok(reportRoute.includes("application/pdf"), "report route PDF content type");

const hub = read("src/components/ReportsHub.tsx");
assert.ok(hub.includes("دریافت PDF") && hub.includes("format=pdf"), "report center offers PDF download");
assert.ok(hub.includes("relativeFolderPath"), "report center shows the folder path inside Reports");

// --- daily ZIP archives: date subfolder per day ---
const archives = read("src/app/api/report-archives/route.ts");
assert.equal((archives.match(/jalaliDateFolder\(day\)/g) ?? []).length, 3, "both ZIP kinds + relative-path header use the jalali date folder");

// --- backups: own folder per backup, metadata sidecar excluded from listing ---
const backup = read("src/lib/backup.ts");
assert.ok(backup.includes("BACKUPS_DIR"), "backup dir comes from the canonical storage layout");
assert.ok(backup.includes("backup-${stem}-"), "each file backup gets its own dated folder");
assert.ok(backup.includes('ent.name === "مشخصات.json"'), "backup folder metadata is not listed as a backup artifact");
assert.ok(backup.includes("folderInfoSaved"), "backup metadata sidecar is written with checksums");

// --- installer + launchers: identical 'Reports' folder in the recorded config ---
// Repo-root installer scripts exist only in the full checkout, not in the
// extracted app bundle used by the fresh-install self-test: skip there.
let repoScripts = true;
try { readRepo("install-windows.ps1"); } catch { repoScripts = false; }
if (repoScripts) {
  const installer = readRepo("install-windows.ps1");
  assert.ok(installer.includes("reportFilesDir = Join-Path $dataRoot 'Reports'"), "installer records reportFilesDir under the data root");
  assert.ok(installer.includes("$env:REPORTS_DIR"), "installer exports REPORTS_DIR");
  const launcher = readRepo("launch-pumpstation.ps1");
  assert.ok(launcher.includes("Join-Path $config.dataRoot 'Reports'"), "launcher falls back to the canonical Reports folder");
  const updaterRoot = readRepo("update-windows.ps1");
  const updaterEmbedded = read("scripts/update-windows.ps1");
  assert.equal(updaterEmbedded, updaterRoot, "embedded updater script must stay byte-identical to the root copy");
  assert.ok(updaterRoot.includes("Join-Path $Config.dataRoot 'Reports'"), "updater resolves the same Reports folder");
} else {
  const updaterEmbedded = read("scripts/update-windows.ps1");
  assert.ok(updaterEmbedded.includes("Join-Path $Config.dataRoot 'Reports'"), "embedded updater resolves the same Reports folder");
  console.log("SKIP | repo-root installer scripts absent in extracted bundle");
}

// --- admin visibility of the canonical folders ---
const admin = read("src/components/AdminTab.tsx");
assert.ok(admin.includes("storagePaths") || admin.includes("پوشه‌های ذخیره‌سازی"), "admin panel shows the canonical storage folders");
assert.ok(admin.includes("x-report-archive-relative-path"), "admin shows where a ZIP archive was saved");

const actions = read("src/app/api/actions/route.ts");
assert.ok(actions.includes("storage: storagePaths()"), "backup.files returns canonical storage paths to admins");

const generator = read("scripts/generate-code-all.mjs");
assert.ok(generator.includes("src/lib/storage-layout.ts"), "storage layout lib is tracked in the code bundle");

console.log("PASS | report folders (date + name + PDF), dated ZIP archives, per-backup folders, identical installer paths");
