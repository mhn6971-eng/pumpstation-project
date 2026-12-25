// Experimental OFFLINE snapshot verification/copy only, NOT an updater.
// No DB ownership, Windows ACL, authentication, crash durability, source trust,
// process shutdown, or active-data replacement is provided. Do not use on real
// data until integrated and tested under the target operating system.
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

const MAX_MANIFEST = 24 * 1024 * 1024;
const MAX_ITEMS = 100000;
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;
function key(s) { return s.toLowerCase(); } // Conservative even on case-sensitive filesystems.
function inside(parent, child) {
  const a = process.platform === 'win32' ? key(parent) : parent;
  const b = process.platform === 'win32' ? key(child) : child;
  const rel = path.relative(a, b);
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}
function overlap(a, b) { return inside(a, b) || inside(b, a); }
function parts(rel) {
  if (typeof rel !== 'string' || !rel || Buffer.byteLength(rel, 'utf8') > 4096 || rel.includes('\\')) throw new Error('invalid snapshot relative path');
  const segments = rel.split('/');
  if (segments.some(x => !x || x === '.' || x === '..' || /[<>:"|?*\u0000-\u001f]/.test(x) || /[. ]$/.test(x) || DEVICE.test(x))) throw new Error('invalid snapshot path component');
  return segments;
}
async function dir(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('absolute directory required');
  let current = path.resolve(input);
  for (;;) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('directory path contains link or non-directory');
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return realpath(input);
}
async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
function parseManifest(raw) {
  let m;
  try { m = JSON.parse(raw.toString('utf8')); } catch { throw new Error('invalid snapshot manifest JSON'); }
  if (!m || m.format !== 'pumpstation-experimental-snapshot' || m.formatVersion !== 1 || !Array.isArray(m.files) || !Array.isArray(m.directories) || m.files.length + m.directories.length > MAX_ITEMS) throw new Error('invalid snapshot manifest');
  const files = new Map(); const directories = new Map();
  for (const entry of m.directories) {
    const seg = parts(entry); const k = key(entry);
    if (directories.has(k)) throw new Error('duplicate snapshot directory');
    directories.set(k, { rel: entry, seg });
  }
  for (const item of m.files) {
    const seg = parts(item?.path); const k = key(item.path);
    if (files.has(k) || directories.has(k) || !Number.isSafeInteger(item.bytes) || item.bytes < 0 || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error('invalid or duplicate snapshot file');
    files.set(k, { rel: item.path, seg, bytes: item.bytes, sha256: item.sha256 });
  }
  for (const item of [...files.values(), ...directories.values()]) {
    for (let i = 1; i < item.seg.length; i++) {
      if (!directories.has(key(item.seg.slice(0, i).join('/')))) throw new Error('snapshot parent directory missing');
    }
  }
  return { files, directories };
}
async function readManifest(root) {
  const name = path.join(root, 'manifest.json'); const info = await lstat(name);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > MAX_MANIFEST) throw new Error('invalid snapshot manifest file');
  const raw = await readFile(name);
  return { ...parseManifest(raw), raw };
}
async function checkTree(data, manifest) {
  const seenFiles = new Set(); const seenDirs = new Set();
  async function walk(current, rel) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const sub = rel ? `${rel}/${entry.name}` : entry.name; parts(sub);
      const file = path.join(current, entry.name); const info = await lstat(file); const k = key(sub);
      if (info.isSymbolicLink()) throw new Error('snapshot contains a link');
      if (info.isDirectory()) {
        if (!manifest.directories.has(k) || seenDirs.has(k)) throw new Error(`unexpected snapshot directory: ${sub}`);
        seenDirs.add(k); await walk(file, sub);
      } else if (info.isFile()) {
        const expected = manifest.files.get(k);
        if (!expected || seenFiles.has(k) || info.size !== expected.bytes || await hash(file) !== expected.sha256) throw new Error(`snapshot file mismatch: ${sub}`);
        seenFiles.add(k);
      } else throw new Error('unsupported snapshot file type');
    }
  }
  await walk(data, '');
  if (seenFiles.size !== manifest.files.size || seenDirs.size !== manifest.directories.size) throw new Error('snapshot files or directories missing');
}
/** Complete content check only, not authentication or a PGlite integrity test. */
export async function verifyExperimentalSnapshot(snapshotRoot) {
  const root = await dir(snapshotRoot); const data = await dir(path.join(root, 'data'));
  const manifest = await readManifest(root);
  await checkTree(data, manifest);
  const after = await readFile(path.join(root, 'manifest.json'));
  if (!after.equals(manifest.raw)) throw new Error('manifest changed during verification');
  return Object.freeze({ fileCount: manifest.files.size, directoryCount: manifest.directories.size });
}
/** Copy a previously made snapshot into a NEW random child. Never writes to the
 * source or an existing DB. Failed partial copies remain for inspection; only
 * successful copies contain COMPLETE.json. Caller must ensure parent ACLs and
 * an offline, stable source. No active-data restore or automatic rollback. */
export async function restoreExperimentalSnapshotCopy({ snapshotRoot, targetParent }) {
  const root = await dir(snapshotRoot); const parent = await dir(targetParent);
  if (overlap(root, parent)) throw new Error('snapshot and target parent overlap');
  const data = await dir(path.join(root, 'data')); const manifest = await readManifest(root);
  await checkTree(data, manifest);
  const target = await mkdtemp(path.join(parent, '.pumpstation-recovery-'));
  const targetData = path.join(target, 'data'); await mkdir(targetData);
  const dirs = [...manifest.directories.values()].sort((a, b) => a.seg.length - b.seg.length);
  for (const entry of dirs) await mkdir(path.join(targetData, ...entry.seg));
  for (const entry of manifest.files.values()) {
    const src = path.join(data, ...entry.seg); const dst = path.join(targetData, ...entry.seg);
    await copyFile(src, dst, constants.COPYFILE_EXCL);
    const info = await lstat(dst);
    if (!info.isFile() || info.size !== entry.bytes || await hash(dst) !== entry.sha256 || await hash(src) !== entry.sha256) throw new Error(`restore copy mismatch: ${entry.rel}`);
  }
  await checkTree(data, manifest);
  await checkTree(targetData, manifest);
  if (!(await readFile(path.join(root, 'manifest.json'))).equals(manifest.raw)) throw new Error('manifest changed during restore');
  // The name does not make the result authoritative or prove durability.
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(target, 'COMPLETE.json'), `${JSON.stringify({ format: 'pumpstation-experimental-recovery-copy', files: manifest.files.size })}\n`, { flag: 'wx', mode: 0o600 });
  return Object.freeze({ root: target, dataDir: targetData, fileCount: manifest.files.size });
}
