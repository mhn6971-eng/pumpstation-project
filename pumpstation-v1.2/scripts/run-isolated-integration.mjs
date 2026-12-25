/**
 * اجرای ایزولهٔ آزمون‌های یکپارچگی (audit1..audit6 + conc):
 * هر آزمون با دیتابیس و پوشه‌های موقت مستقل روی یک سرور اختصاصی اجرا می‌شود تا
 * تغییر PIN یا تنظیمات در یک آزمون، آزمون بعدی را خراب نکند.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const TESTS = ["audit1", "audit2", "audit3", "audit4", "audit5", "audit6", "conc"];
const APP_DIR = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.ISOLATED_PORT || 43155);

async function waitForHealth(baseUrl, child) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited early with code ${child.exitCode}`);
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server did not become healthy at ${baseUrl}`);
}

async function runOne(name, port) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), `pumpstation-iso-${name}-`));
  for (const sub of ["db", "backups", "mirror", "archive", "proc", "pm", "rep", "sec"]) {
    mkdirSync(path.join(tmp, sub), { recursive: true });
  }
  writeFileSync(path.join(tmp, ".pumpstation-synthetic-only"), "SYNTHETIC_ONLY=yes\n", "utf8");
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: "production",
    SYNTHETIC_ONLY: "yes",
    BASE: baseUrl,
    PUMPSTATION_SYNTHETIC_ROOT: tmp,
    PGLITE_DATA_DIR: path.join(tmp, "db"),
    BACKUP_DIR: path.join(tmp, "backups"),
    MIRROR_DIR: path.join(tmp, "mirror"),
    ARCHIVE_DIR: path.join(tmp, "archive"),
    PROCESS_REPORT_DIR: path.join(tmp, "proc"),
    PM_REPORT_DIR: path.join(tmp, "pm"),
    REPORTS_DIR: path.join(tmp, "rep"),
    SESSION_SECRET_DIR: path.join(tmp, "sec"),
    MIRROR_TOKEN_FILE: path.join(tmp, "sec", "mirror.token"),
    ROSTER_FILE: path.join(APP_DIR, "data", "roster.sample.json"),
    ALLOW_SAMPLE_ROSTER: "1",
    ALLOW_DEMO_DATA: "1",
  };
  let server;
  try {
    execFileSync(process.execPath, [path.join(APP_DIR, "scripts", "init-db.mjs")], { cwd: APP_DIR, env, stdio: "pipe" });
    server = spawn(process.execPath, [path.join(APP_DIR, "scripts", "serve.mjs"), "start"], { cwd: APP_DIR, env, stdio: "pipe", detached: true });
    await waitForHealth(baseUrl, server);
    let out = "";
    let exitCode = 0;
    try {
      out = execFileSync(process.execPath, ["--experimental-strip-types", path.join(APP_DIR, "audit", `${name}.mjs`)], {
        cwd: APP_DIR,
        env,
        encoding: "utf8",
      });
    } catch (err) {
      exitCode = err.status ?? 1;
      out = String(err.stdout || "");
    }
    const pass = (out.match(/^(?:PASS|\s*✓)/gm) || []).length;
    const fail = (out.match(/^(?:FAIL|\s*✗)/gm) || []).length;
    console.log(`[isolated] ${name}: pass=${pass} fail=${fail} exit=${exitCode}`);
  } finally {
    if (server && server.pid) {
      try { process.kill(-server.pid, "SIGTERM"); } catch { /* exited */ }
      await new Promise((r) => setTimeout(r, 400));
      try { process.kill(-server.pid, "SIGKILL"); } catch { /* exited */ }
    }
    rmSync(tmp, { recursive: true, force: true });
  }
}

for (const [idx, name] of TESTS.entries()) {
  await runOne(name, PORT + idx);
}
