// Experimental snapshot component; NOT connected to the production updater.
// It cannot establish exclusive database ownership itself. A future coordinator
// must hold a real, independently verified lease for the WHOLE operation.
// This module does not restore, delete or modify source files.
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

const MAX_FILES = 100_000;
const MAX_NAME_BYTES = 4096;

function inside(parent, child) {
  const a = process.platform === "win32" ? parent.toLowerCase() : parent;
  const b = process.platform === "win32" ? child.toLowerCase() : child;
  const relative = path.relative(a, b);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function directory(input, label) {
  if (typeof input !== "string" || !path.isAbsolute(input)) throw new Error(`${label} must be an absolute path`);
  const resolved = await realpath(input);
  if (!(await stat(resolved)).isDirectory()) throw new Error(`${label} must be a directory`);
  return resolved;
}

async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * copy an exclusively-held directory to a new snapshot under backupParent.
 * assertExclusive must verify that a continuously held, OS-appropriate lease
 * still protects the entire operation; a PID, HTTP check, callback returning
 * true, or absence of a lock file alone is NOT sufficient evidence. This
 * experimental component does not implement that lease, publisher verification,
 * encryption, manifest authentication, restoring, or reliable power-loss
 * durability. Do not use with operational data until those are implemented
 * and tested on the target platform. If failure occurs, partial files remain.
 */
export async function createSnapshot({ sourceDir, backupParent, assertExclusive }) {
  if (typeof assertExclusive !== "function") throw new Error("exclusive lease verifier required");
  const [source, parent] = await Promise.all([directory(sourceDir, "sourceDir"), directory(backupParent, "backupParent")]);
  if (inside(source, parent)) throw new Error("backupParent must be outside the source directory");
  async function verifyLease() {
    if (await assertExclusive() !== true) throw new Error("exclusive lease not confirmed");
  }
  await verifyLease();
  const root = await mkdtemp(path.join(parent, ".pumpstation-snapshot-"));
  const resolvedRoot = await realpath(root);
  if (inside(source, resolvedRoot) || inside(resolvedRoot, source)) throw new Error("snapshot and source overlap");
  const target = path.join(root, "data");
  await mkdir(target);
  const files = [];
  const directories = [];
  async function walk(relative) {
    await verifyLease();
    const from = path.join(source, relative);
    const to = path.join(target, relative);
    const names = (await readdir(from)).sort();
    for (const name of names) {
      if (files.length + directories.length >= MAX_FILES) throw new Error("snapshot entry limit exceeded");
      if (name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")) throw new Error("unsafe snapshot path");
      const rel = path.join(relative, name);
      if (Buffer.byteLength(rel, "utf8") > MAX_NAME_BYTES) throw new Error("snapshot path too long");
      const input = path.join(source, rel);
      const output = path.join(target, rel);
      const before = await lstat(input, { bigint: true });
      if (before.isSymbolicLink()) throw new Error("snapshot does not follow symlinks or junctions");
      if (before.isDirectory()) {
        await mkdir(output);
        directories.push(rel.split(path.sep).join("/"));
        await walk(rel);
      } else if (before.isFile()) {
        if (before.size > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("snapshot file is too large");
        await verifyLease();
        await copyFile(input, output, constants.COPYFILE_EXCL);
        const [after, sourceDigest, copiedDigest] = await Promise.all([
          lstat(input, { bigint: true }), fileHash(input), fileHash(output),
        ]);
        if (!after.isFile() || after.isSymbolicLink() || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ino !== after.ino || sourceDigest !== copiedDigest) {
          throw new Error(`source changed during snapshot: ${rel}`);
        }
        files.push({ path: rel.split(path.sep).join("/"), bytes: Number(after.size), sha256: copiedDigest });
      } else {
        throw new Error(`unsupported snapshot file type: ${rel}`);
      }
    }
  }
  await walk("");
  // Recheck every completed file before writing the manifest. This detects
  // some mid-copy changes; it is NOT a substitute for the continuous lease.
  for (const item of files) {
    await verifyLease();
    const relative = item.path.split("/");
    const current = path.join(source, ...relative);
    const saved = path.join(target, ...relative);
    const metadata = await lstat(current, { bigint: true });
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size !== BigInt(item.bytes) ||
        await fileHash(current) !== item.sha256 || await fileHash(saved) !== item.sha256) {
      throw new Error(`source changed before snapshot completion: ${item.path}`);
    }
  }
  await verifyLease();
  const manifest = { format: "pumpstation-experimental-snapshot", formatVersion: 1, files, directories };
  const manifestPath = path.join(root, "manifest.json");
  const handle = await open(manifestPath, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  // Returning a verified snapshot is only valid while the caller maintains the
  // lease and after it independently checks disk durability and backup policy.
  await verifyLease();
  return Object.freeze({ root, dataDir: target, manifestPath, fileCount: files.length });
}
