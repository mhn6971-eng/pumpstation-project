// SYNTHETIC LINUX FIXTURES ONLY. Build and check a migrated data CLONE.
// This is NOT an updater, Windows installer, stop protocol or activation code.
// Caller-supplied callbacks are assertions, not OS-level database ownership.
// Snapshot ACLs/durability, source authenticity, real station operation and
// interruption safety are unverified. Never use on operational data.
import { createSnapshot } from './update-snapshot.mjs';
import { restoreExperimentalSnapshotCopy, verifyExperimentalSnapshot } from './update-snapshot-restore.mjs';

/** Does not modify the live fixture data directory. The migrate and validate
 * callbacks must operate ONLY on dataDir returned to them, never the original.
 * On failure snapshots and partial clones are retained for inspection. */
export async function prepareSyntheticClone({ dataDir, backupParent, cloneParent, assertExclusive, migrateClone, validateClone }) {
  if (process.platform !== 'linux' || process.env.PUMPSTATION_SYNTHETIC_ONLY !== 'yes') throw new Error('Linux synthetic-only preparation');
  if (typeof assertExclusive !== 'function' || typeof migrateClone !== 'function' || typeof validateClone !== 'function') throw new Error('fixture callbacks required');
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  const snapshot = await createSnapshot({ sourceDir:dataDir, backupParent, assertExclusive });
  await verifyExperimentalSnapshot(snapshot.root);
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  const clone = await restoreExperimentalSnapshotCopy({ snapshotRoot:snapshot.root, targetParent:cloneParent });
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  await migrateClone(clone.dataDir);
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  if (await validateClone(clone.dataDir) !== true) throw new Error('candidate fixture validation failed');
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  return Object.freeze({ snapshot, clone, canActivate: false });
}
