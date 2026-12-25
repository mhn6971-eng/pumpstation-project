import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { zipStored } from "../src/lib/zip.ts";
import { stageUpdate } from "../scripts/update-stage.mjs";

const root = await mkdtemp(path.join(os.tmpdir(), "pumpstation-stage-test-"));
const app = path.join(root, "active-app");
const data = path.join(root, "operational-data");
const stageParent = path.join(root, "staging");
const archive = path.join(root, "update.zip");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const entries = [
  { name: "pumpstation-v1.2/package.json", data: Buffer.from(JSON.stringify({ name: "pumpstation-monitoring", version: "1.4.35" })) },
  { name: "pumpstation-v1.2/package-lock.json", data: Buffer.from("{}") },
  { name: "pumpstation-v1.2/scripts/init-db.mjs", data: Buffer.from("// only fixture") },
  { name: "pumpstation-v1.2/scripts/serve.mjs", data: Buffer.from("// only fixture") },
  { name: "pumpstation-v1.2/scripts/update-runner.mjs", data: Buffer.from("// only fixture") },
  { name: "pumpstation-v1.2/launch-pumpstation.ps1", data: Buffer.from("# only fixture") },
  { name: "pumpstation-v1.2/launch-pumpstation.vbs", data: Buffer.from("' only fixture") },
  { name: "pumpstation-v1.2/src/unicode.txt", data: Buffer.from("آزمایش") },
];
const zip = (items) => Buffer.from(zipStored(items));
try {
  await Promise.all([mkdir(app), mkdir(data), mkdir(stageParent)]);
  await writeFile(path.join(app, "active.txt"), "active must remain unchanged");
  await writeFile(path.join(data, "database.txt"), "data must remain unchanged");
  const good = zip(entries);
  await writeFile(archive, good);
  const options = { archive, stageParent, activeAppDir: app, dataDir: data, expectedSha256: sha(good), currentVersion: "1.4.33", expectedVersion: "1.4.35" };
  await assert.rejects(() => stageUpdate({ ...options, expectedSha256: "0".repeat(64) }), /SHA-256 mismatch/);
  await assert.rejects(() => stageUpdate({ ...options, currentVersion: "1.4.35" }), /newer/);
  await assert.rejects(() => stageUpdate({ ...options, expectedVersion: "1.4.36" }), /version mismatch/);
  await assert.rejects(() => stageUpdate({ ...options, stageParent: data }), /inside/);
  await assert.rejects(() => stageUpdate({ ...options, stageParent: app }), /inside/);
  await assert.rejects(() => stageUpdate({ ...options, stageParent: "relative" }), /absolute/);
  assert.deepEqual(await readdir(stageParent), [], "failed preflight must not create a stage");

  const bad = zip([...entries, { name: "pumpstation-v1.2/../outside.txt", data: Buffer.from("no") }]);
  await writeFile(archive, bad);
  await assert.rejects(() => stageUpdate({ ...options, expectedSha256: sha(bad) }), /relative path|مسیر|نامعتبر/);
  const includesData = zip([...entries, { name: "pumpstation-v1.2/.data/pglite/store", data: Buffer.from("no") }]);
  await writeFile(archive, includesData);
  await assert.rejects(() => stageUpdate({ ...options, expectedSha256: sha(includesData) }), /محلی|داده/);
  const corrupted = Buffer.from(good);
  const marker = corrupted.indexOf(Buffer.from("only fixture"));
  assert.notEqual(marker, -1);
  corrupted[marker] ^= 1;
  await writeFile(archive, corrupted);
  await assert.rejects(() => stageUpdate({ ...options, expectedSha256: sha(corrupted) }), /محتوای فایل/);
  assert.deepEqual(await readdir(stageParent), []);
  await writeFile(archive, good);

  // Symlink creation can require special privileges on Windows; the test still
  // checks direct protected paths everywhere and this alias where permitted.
  const alias = path.join(root, "data-alias");
  try { await symlink(data, alias, "junction"); }
  catch (error) { if (process.platform !== "win32" || !["EPERM", "EACCES"].includes(error.code)) throw error; }
  try { await assert.rejects(() => stageUpdate({ ...options, stageParent: alias }), /inside/); }
  catch (error) { if (error.code !== "ENOENT") throw error; }

  const results = await Promise.all([stageUpdate(options), stageUpdate(options)]);
  assert.notEqual(results[0].stageRoot, results[1].stageRoot);
  for (const result of results) {
    assert.equal(result.version, "1.4.35");
    assert.equal(result.sha256, sha(good));
    for (const entry of entries) {
      const extracted = path.join(result.stageRoot, ...entry.name.split("/"));
      assert.deepEqual(await readFile(extracted), entry.data);
    }
  }
  assert.equal(await readFile(path.join(app, "active.txt"), "utf8"), "active must remain unchanged");
  assert.equal(await readFile(path.join(data, "database.txt"), "utf8"), "data must remain unchanged");
  assert.equal((await readdir(root)).includes("outside.txt"), false);
  console.log("PASS | isolated staging: version, hash, zip safety, protected paths and concurrent preparation");
} finally {
  await rm(root, { recursive: true, force: true });
}
