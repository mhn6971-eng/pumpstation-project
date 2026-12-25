// Experimental preparation component, NOT an updater or installer.
// This only inspects an archive and extracts it to a new isolated directory.
// It never stops a server, opens a DB, changes the active app, runs migrations,
// starts a candidate, or provides a release-authentication/trust mechanism.
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { inspectUpdateZip } from "../src/lib/update-zip.ts";
import { isNewerVersion } from "../src/lib/updater.ts";

const MAX_ARCHIVE = 100 * 1024 * 1024;
const APP_ROOT = "pumpstation-v1.2/";

async function existingDirectory(input, name) {
  if (typeof input !== "string" || !path.isAbsolute(input)) throw new Error(`${name} must be an absolute path`);
  const resolved = await realpath(input);
  if (!(await stat(resolved)).isDirectory()) throw new Error(`${name} must be an existing directory`);
  return resolved;
}

function isInsideOrEqual(parent, child) {
  // Windows names are case-insensitive for the installation paths we support.
  const lhs = process.platform === "win32" ? parent.toLowerCase() : parent;
  const rhs = process.platform === "win32" ? child.toLowerCase() : child;
  const relative = path.relative(lhs, rhs);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function readArchive(file) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("archive must be an absolute path");
  const handle = await open(file, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 4 || info.size > MAX_ARCHIVE) throw new Error("invalid archive size or type");
    // Bounded read even if another process appends to the archive after stat.
    const buffer = Buffer.alloc(info.size + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total !== info.size) throw new Error("archive changed during reading");
    return buffer.subarray(0, info.size);
  } finally {
    await handle.close();
  }
}

/**
 * stageParent, activeAppDir and dataDir must all already exist. The caller is
 * responsible for a trusted expected SHA-256, release authenticity, admin PIN,
 * limiting access to stageParent, and excluding any additional sensitive paths.
 * The digest of a locally selected ZIP alone is NOT publisher authentication.
 * Does not follow ZIP symlinks: inspectUpdateZip rejects them before extraction.
 * Failed/incomplete stages are retained, never auto-promoted or auto-deleted.
 */
export async function stageUpdate({ archive, stageParent, activeAppDir, dataDir, expectedSha256, currentVersion, expectedVersion }) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? "")) throw new Error("trusted expected SHA-256 required");
  if (typeof currentVersion !== "string" || typeof expectedVersion !== "string" || !isNewerVersion(expectedVersion, currentVersion)) {
    throw new Error("candidate version must be newer than current version");
  }
  const [parent, app, data] = await Promise.all([
    existingDirectory(stageParent, "stageParent"),
    existingDirectory(activeAppDir, "activeAppDir"),
    existingDirectory(dataDir, "dataDir"),
  ]);
  if (isInsideOrEqual(app, parent) || isInsideOrEqual(data, parent)) throw new Error("stageParent cannot be inside the active app or data directory");
  const buffer = await readArchive(archive);
  const digest = createHash("sha256").update(buffer).digest("hex");
  if (digest !== expectedSha256) throw new Error("archive SHA-256 mismatch");
  const info = await inspectUpdateZip(buffer);
  if (info.version !== expectedVersion) throw new Error("archive version mismatch");

  // Only now create a unique stage. No existing directory is overwritten.
  const stageRoot = await mkdtemp(path.join(parent, ".pumpstation-stage-"));
  const realStage = await realpath(stageRoot);
  if (isInsideOrEqual(app, realStage) || isInsideOrEqual(data, realStage)) throw new Error("unsafe stage location");
  const zip = await yauzl.fromBufferPromise(buffer, { autoClose: true, lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
  try {
    for await (const entry of zip.eachEntry()) {
      // The whole archive was independently validated above; still enforce the
      // output boundary here. Backslashes, traversal, links and duplicate names
      // have been rejected by inspectUpdateZip, including Windows unsafe names.
      if (!entry.fileName.startsWith(APP_ROOT)) throw new Error("entry outside app root");
      const pieces = entry.fileName.split("/").filter(Boolean);
      const target = path.resolve(stageRoot, ...pieces);
      if (!isInsideOrEqual(stageRoot, target) || target === stageRoot) throw new Error("entry escapes stage");
      if (entry.fileName.endsWith("/")) {
        await mkdir(target, { recursive: true });
      } else {
        await mkdir(path.dirname(target), { recursive: true });
        const input = await zip.openReadStreamPromise(entry);
        await pipeline(input, createWriteStream(target, { flags: "wx", mode: 0o600 }));
      }
    }
  } finally {
    if (zip.isOpen) zip.close();
  }
  return Object.freeze({ stageRoot, stagedApp: path.join(stageRoot, "pumpstation-v1.2"), version: info.version, sha256: digest, entryCount: info.entryCount });
}
