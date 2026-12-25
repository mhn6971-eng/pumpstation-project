// Experimental file-swap component, for isolated fixtures ONLY. NOT an updater.
// It does not stop processes, lock a DB, check migration/backup, validate release
// authenticity, implement Windows recovery, or authorize writes. In particular,
// assertSafe is a caller assertion, not proof of exclusive DB ownership.
// Never call on real data or an operational installation.
import { randomBytes } from 'node:crypto';
import { lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

function inside(parent, child) {
  const a = process.platform === 'win32' ? parent.toLowerCase() : parent;
  const b = process.platform === 'win32' ? child.toLowerCase() : child;
  const rel = path.relative(a, b);
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}
function overlaps(a, b) { return inside(a, b) || inside(b, a); }
async function existingDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('absolute directory required');
  let segment = path.resolve(dir);
  for (;;) {
    const info = await lstat(segment);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('directory or ancestor is a link or not a directory');
    const parent = path.dirname(segment);
    if (parent === segment) break;
    segment = parent;
  }
  return realpath(dir);
}
async function absent(file) {
  try { await lstat(file); return false; }
  catch (e) { if (e.code === 'ENOENT') return true; throw e; }
}
async function writeIntent(handle, obj) {
  await handle.writeFile(`${JSON.stringify(obj)}\n`);
  await handle.sync();
}

/** Rename active app to previous, then stage to active. No deletion or automatic
 * rollback. If an exception occurs after the first rename, the old app remains
 * in previous and an intent/lock remain; caller must stop and inspect. Its
 * journal is append-only but this is not Windows crash durability proof.
 * The callback is NOT a lock and is NOT sufficient for operational use. */
export async function swapAppForSyntheticFixture({ installRoot, protectedDirs, assertSafe }) {
  if (process.env.PUMPSTATION_SYNTHETIC_ONLY !== 'yes') throw new Error('synthetic-only opt-in required');
  if (typeof assertSafe !== 'function' || !Array.isArray(protectedDirs) || protectedDirs.length < 1) throw new Error('synthetic safety callback and protected directories required');
  const root = await existingDir(installRoot);
  const active = path.join(root, 'app');
  const staged = path.join(root, 'app.staged');
  const previous = path.join(root, 'app.previous');
  const guard = path.join(root, '.experimental-swap.lock');
  const journal = path.join(root, '.experimental-swap.journal');
  if (await existingDir(active) !== active || await existingDir(staged) !== staged) throw new Error('unsafe app or stage alias');
  if (!await absent(previous) || !await absent(guard) || !await absent(journal)) throw new Error('previous app or transaction marker exists');
  const protectedReal = await Promise.all(protectedDirs.map(existingDir));
  for (const target of [active, staged, previous]) for (const reserved of protectedReal) {
    if (overlaps(target, reserved)) throw new Error('app paths overlap protected data');
  }
  if (await assertSafe() !== true) throw new Error('fixture safety assertion refused');
  const token = randomBytes(24).toString('hex');
  const lock = await open(guard, 'wx', 0o600);
  let journalHandle;
  let committed = false;
  try {
    await lock.writeFile(token); await lock.sync();
    journalHandle = await open(journal, 'wx', 0o600);
    await writeIntent(journalHandle, { event: 'prepare', token });
    if (await assertSafe() !== true) throw new Error('fixture safety assertion refused');
    await writeIntent(journalHandle, { event: 'rename_old_intent' });
    await rename(active, previous);
    await writeIntent(journalHandle, { event: 'rename_old_done' });
    if (await assertSafe() !== true) throw new Error('fixture safety assertion refused');
    await writeIntent(journalHandle, { event: 'rename_new_intent' });
    await rename(staged, active);
    await writeIntent(journalHandle, { event: 'rename_new_done' });
    committed = true;
  } finally {
    if (journalHandle) await journalHandle.close();
    await lock.close();
  }
  if (committed) {
    if (await readFile(guard, 'utf8') !== token) throw new Error('transaction lock changed; not removed');
    await unlink(guard);
  }
  return Object.freeze({ active, previous, journal });
}
