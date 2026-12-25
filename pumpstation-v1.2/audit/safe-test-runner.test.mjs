import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
assert.doesNotMatch(pkg.scripts["test:audit"], /audit[1-6]\.mjs|conc\.mjs/, "default npm test suite must not execute server-facing mutation tests");
assert.match(pkg.scripts["test:audit"], /safe-test-runner/);

const env = { ...process.env };
for (const key of ["SYNTHETIC_ONLY", "PUMPSTATION_SYNTHETIC_ROOT", "PGLITE_DATA_DIR", "BASE"]) delete env[key];
const blocked = spawnSync(process.execPath, [path.join(root, "audit/audit2.mjs")], { cwd: root, env, encoding: "utf8", timeout: 5000 });
assert.equal(blocked.status, 2, "server mutation tests without explicit synthetic opt-in must stop before any HTTP request");
assert.match(blocked.stderr, /REFUSING HTTP integration audit/);

const temp = mkdtempSync(path.join(os.tmpdir(), "pumpstation-synthetic-guard-"));
try {
  const db = path.join(temp, "db"); mkdirSync(db);
  writeFileSync(path.join(temp, ".pumpstation-synthetic-only"), "SYNTHETIC_ONLY=yes\n");
  const guard = path.join(root, "audit/synthetic-integration-guard.mjs");
  const run = (extra = {}) => spawnSync(process.execPath, ["--input-type=module", "-e", `import(${JSON.stringify(guard)})`], {
    cwd: root,
    env: { ...env, SYNTHETIC_ONLY: "yes", PUMPSTATION_SYNTHETIC_ROOT: temp, PGLITE_DATA_DIR: db, BASE: "http://127.0.0.1:43127", ...extra },
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(run().status, 0, "explicit marker + child database + loopback URL satisfy the guard without opening a socket");
  const remote = run({ BASE: "https://example.invalid" });
  assert.equal(remote.status, 2);
  assert.match(remote.stderr, /restricted to loopback/);
} finally { rmSync(temp, { recursive: true, force: true }); }
console.log("PASS | default audit is offline-only; integration scripts fail closed without explicit marked synthetic data and loopback URL");
