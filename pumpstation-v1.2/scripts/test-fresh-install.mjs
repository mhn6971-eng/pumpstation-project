#!/usr/bin/env node
/**
 * آزمون نصب تازه از صفر (۱٫۴٫۴، بخش ۵) — معیار نهایی نصب‌پذیری بسته.
 *
 *   node scripts/test-fresh-install.mjs
 *
 * زنجیره: استخراج CODE_ALL در پوشهٔ موقت ← npm ci ← db:migrate (دیتابیس
 * خالی) ← build ← start ← /api/health ← /api/state ← npm test کامل ← پاک‌سازی.
 * خروج ۰ = بسته نصب‌پذیر است؛ خروج ۱ + گزارش دقیق مرحله/سنجه = شکست.
 * Idempotent (پوشهٔ موقت یکتا در هر اجرا)؛ پوشه همیشه پاک می‌شود (finally)،
 * مگر FRESH_KEEP=1. پورت با FRESH_PORT (پیش‌فرض 3210).
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractBundle } from "./extract-code-all.mjs";

const appRoot = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const bundle = process.env.FRESH_BUNDLE ?? path.join(appRoot, "CODE_ALL_FA.txt");
const PORT = Number(process.env.FRESH_PORT ?? 3210);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(path.join(os.tmpdir(), "pumpstation-fresh-"));
const dataDir = path.join(tmp, ".data", "pglite");
const backupDir = path.join(tmp, ".data", "backups");
const archiveDir = path.join(backupDir, "archive");
const catalogDir = path.join(backupDir, "catalogs-legacy");
const mirrorDir = path.join(tmp, ".data", "mirror");
const mirrorTokenFile = path.join(tmp, ".data", "mirror-token");
const processReportDir = path.join(tmp, "گزارشات", "گزارشات فرایند");
const pmReportDir = path.join(tmp, "گزارشات", "PM");
const rosterFile = path.join(tmp, "data", "roster.local.json");
let server = null;

const tail = (s, n = 8) => String(s || "").trim().split("\n").slice(-n).join(" | ");
const ok = (step, detail = "") => console.log(`FRESH-INSTALL PASS | ${step}${detail ? ` | ${detail}` : ""}`);
const fail = (step, detail) => {
  console.error(`FRESH-INSTALL FAIL | ${step} | ${detail}`);
  throw new Error(step);
};

const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd: tmp, timeout: opts.timeout ?? 600000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, DATABASE_URL: "", BACKUP_DIR: backupDir, CATALOG_DIR: catalogDir, ARCHIVE_DIR: archiveDir, MIRROR_DIR: mirrorDir, MIRROR_TOKEN_FILE: mirrorTokenFile, PROCESS_REPORT_DIR: processReportDir, PM_REPORT_DIR: pmReportDir, ROSTER_FILE: rosterFile, ADMIN_PIN: "9009", ...(opts.env ?? {}) } }, (error, stdout, stderr) => {
    resolve({ code: error ? 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
  });
});
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

function killServer() {
  if (!server || !server.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-server.pid, "SIGKILL");
  } catch {
    try { server.kill("SIGKILL"); } catch {}
  }
  server = null;
}

try {
  if (!existsSync(bundle)) fail("bundle", `پیدا نشد: ${bundle}`);

  // ۱) استخراج بسته در پوشهٔ موقت تازه
  const { files, skipped } = extractBundle(bundle, tmp);
  // روستر نمونه فقط برای fixture تست، با نام محلی؛ production نباید به fallback تکیه کند.
  copyFileSync(path.join(tmp, "data", "roster.sample.json"), path.join(tmp, "data", "roster.local.json"));
  ok("extract", `${files.length} files${skipped.length ? ` (${skipped.length} skipped)` : ""}`);

  // ۲) نصب وابستگی‌ها (با lockfile داخل بسته: npm ci قطعی)
  const hasLock = existsSync(path.join(tmp, "package-lock.json"));
  const inst = await run(npmCmd, hasLock ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-audit", "--no-fund"], { timeout: 900000 });
  if (inst.code !== 0) fail("npm-install", tail(inst.stderr || inst.stdout));
  ok("npm-install", hasLock ? "npm ci" : "npm install");

  // ۳) مهاجرت روی دیتابیس خالی
  const mig = await run("node", ["scripts/init-db.mjs"], { env: { PGLITE_DATA_DIR: dataDir } });
  if (mig.code !== 0 || !mig.stdout.includes("[migrate] done")) fail("db-migrate", tail(mig.stderr || mig.stdout));
  if (!mig.stdout.includes("0005_megger_pi") || !mig.stdout.includes("0006_alerts_open_unique") || !mig.stdout.includes("0007_report_queue_and_remove_backup_channel") || !mig.stdout.includes("0008_motor_service_report_link")) fail("db-migrate", "مهاجرت‌های 0005 تا 0008 کامل اجرا نشدند");
  ok("db-migrate", "0000..0008");

  // ۴) بیلد تولیدی
  const bld = await run(npmCmd, ["run", "build"], { timeout: 900000 });
  if (bld.code !== 0) fail("build", tail(bld.stderr || bld.stdout));
  ok("build");

  // ۵) استارت در پس‌زمینه + انتظار سلامت (تا ~۱۲۰ ثانیه)
  server = spawn("node", ["scripts/serve.mjs", "start"], {
    cwd: tmp,
    // نمونهٔ حساب‌ها برای آزمون HTTP؛ این opt-in فقط به پردازهٔ آزمون داده می‌شود.
    env: { ...process.env, DATABASE_URL: "", BACKUP_DIR: backupDir, CATALOG_DIR: catalogDir, ARCHIVE_DIR: archiveDir, MIRROR_DIR: mirrorDir, MIRROR_TOKEN_FILE: mirrorTokenFile, PROCESS_REPORT_DIR: processReportDir, PM_REPORT_DIR: pmReportDir, ROSTER_FILE: rosterFile, ADMIN_PIN: "9009", NODE_ENV: "production", ALLOW_SAMPLE_ROSTER: "1", PORT: String(PORT), PGLITE_DATA_DIR: dataDir },
    detached: process.platform !== "win32",
    stdio: "ignore",
  });
  if (typeof server.unref === "function") server.unref();
  let healthy = false;
  let lastErr = "";
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const h = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (h.ok) { healthy = true; break; }
      lastErr = `status=${h.status}`;
    } catch (e) { lastErr = e instanceof Error ? e.message : String(e); }
  }
  if (!healthy) fail("start+health", lastErr);
  ok("start+health", BASE);

  // ۶) ورود + خواندن وضعیت (اثبات زنده‌بودن /api/state پس از migrate تازه)
  const login = await fetch(`${BASE}/api/auth`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "admin", pin: "9009" }) });
  if (login.status !== 200) fail("login", `status=${login.status}`);
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const st = await fetch(`${BASE}/api/state`, { headers: { cookie } });
  const stateText = await st.text();
  if (!st.ok) fail("state", `status=${st.status} body=${stateText.slice(0, 500)}`);
  const sj = await Promise.resolve().then(() => JSON.parse(stateText)).catch(() => null);
  if (!sj || sj.ok === false) fail("state", sj?.error ?? "پاسخ نامعتبر");
  if (sj.motors?.length !== 8 || sj.motors.some((m) => m.state !== "unknown" || m.totalHours !== 0)) {
    fail("production-safe-seed", "موتورهای نصب تازه باید بررسی‌نشده و بدون ساعت نمونه باشند");
  }
  if ((sj.counts?.readings ?? -1) !== 0 || (sj.counts?.alerts ?? -1) !== 0 || (sj.alerts?.length ?? -1) !== 0) {
    fail("production-safe-seed", "نصب تازهٔ production دادهٔ تله‌متری/هشدار ساختگی دارد");
  }
  ok("production-safe-seed", "8 موتور بررسی‌نشده؛ بدون قرائت/هشدار نمونه");
  ok("state", `motors=${sj.motors?.length ?? "?"} equipment=${sj.equipment?.length ?? "?"}`);

  // بک‌آپ فایلی باید واقعاً جدول‌های داده‌دار را صادر کند، در فهرست ظاهر شود،
  // چک‌سامش تأیید شود و همان فایل از مسیر دانلود قابل خواندن باشد.
  const action = async (name, payload = {}) => {
    const response = await fetch(`${BASE}/api/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ action: name, payload }),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  const createdBackup = await action("backup.create");
  if (createdBackup.status !== 200 || createdBackup.body.ok !== true || typeof createdBackup.body.file !== "string" || typeof createdBackup.body.bundle !== "string") {
    fail("backup-create", `status=${createdBackup.status} ${JSON.stringify(createdBackup.body).slice(0, 500)}`);
  }
  const fullBundle = await action("backup.bundle.verify", { name: createdBackup.body.bundle });
  const fullCounts = fullBundle.body.tableCounts ?? {};
  const fullRequiredTables = ["valueAudits", "processReadings", "dailyTotals", "motorReadings", "motorStateLogs", "motorServices", "meggerTests", "oilChanges", "equipmentReports", "pmRecords", "pmTemplates", "catalogs", "alerts", "activity", "problems", "sendQueue", "reports", "operatorNotes", "motors", "equipment", "channels", "shifts", "settings", "archiveRuns", "motorReadingsArchive", "processReadingsArchive"];
  if (fullBundle.status !== 200 || fullBundle.body.ok !== true || fullBundle.body.complete !== true || fullRequiredTables.some((table) => !Object.hasOwn(fullCounts, table)) || fullCounts.motors !== 8 || fullCounts.equipment < 1) {
    fail("backup-full-bundle", JSON.stringify(fullBundle.body).slice(0, 500));
  }
  const listedBackups = await action("backup.files");
  const listedFile = listedBackups.body.files?.find((item) => item.file === createdBackup.body.file && item.kind === "json");
  if (!listedFile) fail("backup-list", `فایل ساخته‌شده در فهرست نیست: ${createdBackup.body.file}`);
  const checkedBackup = await action("backup.verify", { file: listedFile.file });
  if (checkedBackup.body.ok !== true || checkedBackup.body.checksumOk !== true || checkedBackup.body.counts?.equipment < 1 || checkedBackup.body.counts?.motors !== 8) {
    fail("backup-verify", JSON.stringify(checkedBackup.body).slice(0, 500));
  }
  const downloaded = await fetch(`${BASE}/api/backup-files?file=${encodeURIComponent(listedFile.file)}`, { headers: { cookie } });
  const downloadedJson = await downloaded.json().catch(() => null);
  const expectedTables = ["valueAudits", "processReadings", "dailyTotals", "motorReadings", "motorStateLogs", "motorServices", "meggerTests", "oilChanges", "equipmentReports", "pmRecords", "pmTemplates", "catalogs", "alerts", "activity", "problems", "sendQueue", "reports", "operatorNotes", "motors", "equipment", "channels", "shifts", "settings"];
  if (!downloaded.ok || !downloadedJson || expectedTables.some((table) => !Array.isArray(downloadedJson[table])) || downloadedJson.equipment.length < 1 || downloadedJson.motors.length !== 8) {
    fail("backup-download", `status=${downloaded.status} tables=${Object.keys(downloadedJson ?? {}).length}`);
  }
  ok("backup-create-list-verify-download", `JSON tables=${expectedTables.length}; full bundle tables=${fullRequiredTables.length} rows=${fullBundle.body.rows}; equipment=${downloadedJson.equipment.length} motors=${downloadedJson.motors.length}`);

  // ۷) مجموعهٔ کامل تست‌ها روی نصب تازه
  const tst = await run(npmCmd, ["test"], { env: { BASE }, timeout: 900000 });
  if (tst.code !== 0) {
    const fails = tst.stdout.split("\n").filter((l) => l.startsWith("FAIL") || l.includes("✗")).slice(0, 20);
    fail("npm-test", [fails.join(" | "), `stdout=${tail(tst.stdout, 16)}`, `stderr=${tail(tst.stderr, 16)}`].filter(Boolean).join(" || "));
  }
  const passN = (tst.stdout.match(/^PASS /gm) ?? []).length;
  const tickN = (tst.stdout.match(/✓/g) ?? []).length;
  const auditFailures = tst.stdout.split("\n").filter((line) => line.startsWith("FAIL |"));
  if (auditFailures.length) fail("npm-test-audit", auditFailures.join(" || "));
  ok("npm-test", `${passN + tickN} checks (PASS=${passN} tick=${tickN}; reported failures=0)`);
  for (const m of tst.stdout.match(/^(total=\d+ pass=\d+ fail=\d+|audit5: \d+\/\d+)$/gm) ?? []) console.log(`FRESH-INSTALL SUITE | ${m}`);

  // ۸) ساخت بستهٔ ساختگی روی نصب مبدأ، کپی به نصب جدا و آزمون verify؛
  // بازیابی bundle از API عمداً غیرفعال است و باید به‌صورت fail-closed بماند.
  const sourceBundleResponse = await fetch(`${BASE}/api/actions`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ action: "backup.bundle.create", payload: {} }) });
  const sourceBundleResult = await sourceBundleResponse.json().catch(() => null);
  if (!sourceBundleResponse.ok || sourceBundleResult?.ok !== true) fail("cross-install-bundle-create", sourceBundleResult?.error ?? `status=${sourceBundleResponse.status}`);
  killServer();
  await new Promise((r) => setTimeout(r, 500));
  const sourceBundleRoot = path.join(backupDir, "bundles");
  const candidates = readdirSync(sourceBundleRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name.startsWith("pumpstation-bundle-"));
  const sourceBundles = candidates.map((entry) => {
    const manifest = JSON.parse(readFileSync(path.join(sourceBundleRoot, entry.name, "manifest.json"), "utf8"));
    return { name: entry.name, manifest };
  }).sort((a, b) => a.manifest.createdAt.localeCompare(b.manifest.createdAt));
  const chosen = sourceBundles[sourceBundles.length - 1];
  if (!chosen || !chosen.manifest.complete) fail("cross-install-bundle", "بستهٔ ساختگی باید کامل و قابل‌انتقال باشد");
  const restoreRoot = path.join(tmp, "restore-target");
  const restoreDataDir = path.join(restoreRoot, ".data", "pglite");
  const restoreBackupDir = path.join(restoreRoot, ".data", "backups");
  const restoreArchiveDir = path.join(restoreBackupDir, "archive");
  const restoreBundlesDir = path.join(restoreBackupDir, "bundles");
  mkdirSync(restoreBundlesDir, { recursive: true });
  cpSync(path.join(sourceBundleRoot, chosen.name), path.join(restoreBundlesDir, chosen.name), { recursive: true });
  const targetMig = await run("node", ["scripts/init-db.mjs"], { env: { PGLITE_DATA_DIR: restoreDataDir, BACKUP_DIR: restoreBackupDir, ARCHIVE_DIR: restoreArchiveDir } });
  if (targetMig.code !== 0 || !targetMig.stdout.includes("[migrate] done")) fail("cross-install-migrate", tail(targetMig.stderr || targetMig.stdout));

  server = spawn("node", ["scripts/serve.mjs", "start"], {
    cwd: tmp,
    env: { ...process.env, DATABASE_URL: "", BACKUP_DIR: restoreBackupDir, ARCHIVE_DIR: restoreArchiveDir, MIRROR_DIR: path.join(restoreRoot, ".data", "mirror"), MIRROR_TOKEN_FILE: path.join(restoreRoot, ".data", "mirror-token"), ROSTER_FILE: rosterFile, ADMIN_PIN: "9009", NODE_ENV: "production", ALLOW_SAMPLE_ROSTER: "1", PORT: String(PORT), PGLITE_DATA_DIR: restoreDataDir },
    detached: process.platform !== "win32",
    stdio: "ignore",
  });
  if (typeof server.unref === "function") server.unref();
  let targetHealthy = false;
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 1000));
    try { const response = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) }); if (response.ok) { targetHealthy = true; break; } } catch {}
  }
  if (!targetHealthy) fail("cross-install-start", "نصب هدف پس از migrate سالم نشد");
  const targetLogin = await fetch(`${BASE}/api/auth`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "admin", pin: "9009" }) });
  if (targetLogin.status !== 200) fail("cross-install-login", `status=${targetLogin.status}`);
  let targetCookie = (targetLogin.headers.get("set-cookie") || "").split(";")[0];
  const targetAction = async (action, payload = {}) => {
    const response = await fetch(`${BASE}/api/actions`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: targetCookie }, body: JSON.stringify({ action, payload }) });
    return { response, json: await response.json().catch(() => null) };
  };
  const targetVerify = await targetAction("backup.bundle.verify", { name: chosen.name });
  if (!targetVerify.response.ok || targetVerify.json?.ok !== true || targetVerify.json?.complete !== true) fail("cross-install-verify", String(targetVerify.json?.error ?? targetVerify.response.status));
  const restoreGuard = await targetAction("backup.bundle.restore", { name: chosen.name });
  if (restoreGuard.response.status !== 400 || restoreGuard.json?.ok !== false || !String(restoreGuard.json?.error ?? "").includes("تأیید صریح")) {
    fail("cross-install-restore-confirmation", `بازیابی بدون تأیید باید رد شود؛ status=${restoreGuard.response.status}`);
  }
  const targetOnlyTag = `RESTORE-ONLY-${Date.now().toString().slice(-6)}`;
  const targetOnly = await targetAction("equipment.save", { tag: targetOnlyTag, name: "رکورد آزمایشی فقط مقصد", category: "پمپ‌ها" });
  if (!targetOnly.response.ok || targetOnly.json?.ok !== true) fail("cross-install-restore-fixture", String(targetOnly.json?.error ?? targetOnly.response.status));
  const targetRestore = await targetAction("backup.bundle.restore", { name: chosen.name, confirm: "RESTORE_FULL_BUNDLE" });
  if (!targetRestore.response.ok || targetRestore.json?.ok !== true || targetRestore.json?.rows !== chosen.manifest.tables.reduce((sum, table) => sum + table.rows, 0)) {
    fail("cross-install-restore", String(targetRestore.json?.error ?? targetRestore.response.status));
  }
  const targetStateAfterRestore = await fetch(`${BASE}/api/state`, { headers: { cookie: targetCookie }, cache: "no-store" }).then((response) => response.json()).catch(() => null);
  if (!targetStateAfterRestore || targetStateAfterRestore.equipment?.some((item) => item.tag === targetOnlyTag) || targetStateAfterRestore.motors?.length !== 8 || targetStateAfterRestore.equipment?.length !== 124) {
    fail("cross-install-restored-data", `motors=${targetStateAfterRestore?.motors?.length} equipment=${targetStateAfterRestore?.equipment?.length}`);
  }
  ok("cross-install-bundle-restore", `همهٔ ${targetRestore.json.rows} ردیف و تاریخچهٔ آرشیوی restore شد؛ نسخهٔ ایمنی ${targetRestore.json.safetyBundle} ساخته شد`);

  console.log("FRESH-INSTALL RESULT | OK");
} catch (error) {
  console.error("FRESH-INSTALL RESULT | FAIL", error instanceof Error ? `| ${error.stack ?? error.message}` : `| ${String(error)}`);
  process.exitCode = 1;
} finally {
  killServer();
  if (process.env.FRESH_KEEP === "1") console.log(`kept: ${tmp}`);
  else rmSync(tmp, { recursive: true, force: true });
}
