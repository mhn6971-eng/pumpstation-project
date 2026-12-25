import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createSnapshot } from "../scripts/update-snapshot.mjs";

const root = await mkdtemp(path.join(os.tmpdir(), "pumpstation-snapshot-test-"));
const sourceDir = path.join(root, "fake-database");
const backupParent = path.join(root, "backups");
try {
  await mkdir(sourceDir);
  await mkdir(backupParent);
  await mkdir(path.join(sourceDir, "nested"));
  await mkdir(path.join(sourceDir, "empty"));
  await writeFile(path.join(sourceDir, "table.bin"), Buffer.from([0, 1, 2, 3, 255]));
  await writeFile(path.join(sourceDir, "nested", "گزارش.txt"), "synthetic data");
  const good = { sourceDir, backupParent, assertExclusive: async () => true };
  await assert.rejects(() => createSnapshot({ ...good, assertExclusive: undefined }), /lease verifier/);
  await assert.rejects(() => createSnapshot({ ...good, assertExclusive: async () => false }), /not confirmed/);
  await assert.rejects(() => createSnapshot({ ...good, backupParent: sourceDir }), /outside/);
  await assert.rejects(() => createSnapshot({ ...good, backupParent: path.join(sourceDir, "nested") }), /outside/);
  assert.deepEqual(await readdir(backupParent), [], "invalid preflight must not create a snapshot");

  const snapshot = await createSnapshot(good);
  assert.equal(snapshot.fileCount, 2);
  const manifest = JSON.parse(await readFile(snapshot.manifestPath, "utf8"));
  assert.equal(manifest.format, "pumpstation-experimental-snapshot");
  assert.ok(manifest.directories.includes("empty"));
  for (const file of manifest.files) {
    const src = await readFile(path.join(sourceDir, ...file.path.split("/")));
    const dst = await readFile(path.join(snapshot.dataDir, ...file.path.split("/")));
    assert.deepEqual(dst, src);
    assert.equal(file.sha256, createHash("sha256").update(src).digest("hex"));
    assert.equal(file.bytes, src.length);
  }
  let checks = 0;
  await assert.rejects(() => createSnapshot({ ...good, assertExclusive: async () => ++checks < 3 }), /lease not confirmed/);
  const children = await readdir(backupParent);
  assert.equal(children.length, 2, "failed partial snapshot is retained for inspection");
  const incomplete = children.find((name) => name !== path.basename(snapshot.root));
  await assert.rejects(() => readFile(path.join(backupParent, incomplete, "manifest.json")), { code: "ENOENT" });

  // Simulate a broken lease: change a file after it was copied but before the
  // final check. This detects this case, but cannot prove exclusive ownership.
  let mutationChecks = 0;
  await assert.rejects(() => createSnapshot({ ...good, assertExclusive: async () => {
    mutationChecks += 1;
    if (mutationChecks === 7) await writeFile(path.join(sourceDir, "nested", "گزارش.txt"), "changed after copy");
    return true;
  } }), /source changed before snapshot completion/);
  await writeFile(path.join(sourceDir, "nested", "گزارش.txt"), "synthetic data");

  // If supported, links inside the source are rejected rather than followed.
  let hasLink = false;
  try { await symlink(path.join(sourceDir, "table.bin"), path.join(sourceDir, "outside-link"), "file"); hasLink = true; }
  catch (error) { if (process.platform !== "win32" || !["EPERM", "EACCES"].includes(error.code)) throw error; }
  if (hasLink) await assert.rejects(() => createSnapshot(good), /symlinks/);
  assert.deepEqual(await readFile(path.join(sourceDir, "table.bin")), Buffer.from([0, 1, 2, 3, 255]));
  assert.equal(await readFile(path.join(sourceDir, "nested", "گزارش.txt"), "utf8"), "synthetic data");
  console.log("PASS | experimental snapshot: lease checks, copy verification, symlink rejection and non-overwrite");
} finally {
  await rm(root, { recursive: true, force: true });
}
