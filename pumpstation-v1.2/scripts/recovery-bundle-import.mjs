// EXPERIMENTAL: copy an already-created logical recovery bundle into a separate
// candidate installation. Does not restore, start, stop, or touch a database.
// NOT an updater. Caller must prove the destination is a new isolated install,
// then use the app's full bundle verifier and explicitly confirm restore.
// No Windows, hostile local filesystem, interruption, or operational-data proof.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 100000;
function inside(parent, child) {
  const a = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const b = process.platform === 'win32' ? child.toLowerCase() : child;
  const r = path.relative(a, b);
  return !r || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
}
async function hash(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
function regularName(name) { return /^[A-Za-z0-9_.-]+$/.test(name) && name !== '.' && name !== '..'; }
async function safeDir(dir) {
  if (!path.isAbsolute(dir)) throw new Error('absolute directory path required');
  let current = path.resolve(dir);
  for (;;) {
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('directory path contains link or non-directory');
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return realpath(dir);
}

/** Copy only manifest-declared files, comparing SHA-256 before and after.
 * Keeps failed copies for inspection without publishing manifest.json. Source
 * bundle must be stable; hashes do not authenticate its creator. Never use a
 * live DB directory as input. The app verifier remains mandatory. */
export async function importRecoveryBundle({ sourceDir, targetBundlesDir }) {
  const source = await safeDir(sourceDir);
  const targetParent = await safeDir(targetBundlesDir);
  if (inside(source, targetParent) || inside(targetParent, source)) throw new Error('source and target overlap');
  const name = path.basename(source);
  if (!/^pumpstation-bundle-[a-zA-Z0-9_-]+$/.test(name)) throw new Error('invalid bundle folder name');
  const manifestFile = path.join(source, 'manifest.json');
  const mf = await lstat(manifestFile);
  if (!mf.isFile() || mf.isSymbolicLink() || mf.size > MAX_MANIFEST_BYTES) throw new Error('invalid manifest file');
  const raw = await readFile(manifestFile);
  const manifest = JSON.parse(raw.toString('utf8'));
  if (manifest.format !== 'pumpstation-recovery-bundle' || manifest.formatVersion !== 1 || manifest.name !== name ||
      !Array.isArray(manifest.tables) || !Array.isArray(manifest.assets) ||
      !Array.isArray(manifest.missingCatalogFiles) || !Array.isArray(manifest.missingColdFiles) ||
      !manifest.complete || manifest.missingCatalogFiles.length || manifest.missingColdFiles.length) throw new Error('invalid or incomplete recovery bundle');
  if (manifest.tables.length + manifest.assets.length > MAX_ITEMS) throw new Error('bundle item limit exceeded');
  const items = [];
  const used = new Set();
  for (const table of manifest.tables) {
    if (typeof table.table !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]*$/.test(table.table) || table.file !== `tables/${table.table}.jsonl.gz`) throw new Error('invalid table path');
    items.push({ rel: table.file, size: table.bytes, digest: table.fileSha256 });
  }
  for (const asset of manifest.assets) {
    const parts = typeof asset.path === 'string' ? asset.path.split('/') : [];
    if (parts.length !== 3 || parts[0] !== 'assets' || !['catalogs', 'archive'].includes(parts[1]) || !regularName(parts[2])) throw new Error('invalid asset path');
    items.push({ rel: asset.path, size: asset.bytes, digest: asset.sha256 });
  }
  if (!manifest.tables.length) throw new Error('no tables');
  for (const item of items) {
    const key = item.rel.toLowerCase();
    if (used.has(key) || !Number.isSafeInteger(item.size) || item.size < 0 || !/^[a-f0-9]{64}$/.test(item.digest)) throw new Error('invalid or duplicate item');
    used.add(key);
    const pieces = item.rel.split('/');
    let parent = source;
    for (const segment of pieces.slice(0, -1)) {
      parent = path.join(parent, segment);
      const info = await lstat(parent);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('bundle contains links');
    }
    const file = path.join(source, ...pieces);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== item.size || await hash(file) !== item.digest) throw new Error(`bundle file mismatch: ${item.rel}`);
  }
  // mkdir is exclusive; a prior result, incomplete copy, or same-name backup is never overwritten.
  const target = path.join(targetParent, name);
  await mkdir(target);
  for (const item of items) {
    const from = path.join(source, ...item.rel.split('/'));
    const to = path.join(target, ...item.rel.split('/'));
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to, constants.COPYFILE_EXCL);
    const info = await lstat(to);
    if (!info.isFile() || info.size !== item.size || await hash(to) !== item.digest || await hash(from) !== item.digest) throw new Error(`copy verification failed: ${item.rel}`);
  }
  if (!(await readFile(manifestFile)).equals(raw)) throw new Error('manifest changed during copy');
  const tmp = path.join(target, `.manifest-${randomBytes(8).toString('hex')}.tmp`);
  await writeFile(tmp, raw, { flag: 'wx' });
  await rename(tmp, path.join(target, 'manifest.json'));
  return { name, destination: target, files: items.length };
}
