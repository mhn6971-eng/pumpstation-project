// SYNTHETIC FIXTURES ONLY: connects snapshot, migration callback and app swap.
// Not connected to the installer or an operational updater. This cannot establish
// Windows shutdown, exclusive DB ownership, rollback after migration, a secure
// backup, release identity or interruption/power-loss durability. DO NOT USE
// ON REAL STATIONS. The caller's callback assertions are not OS-level proof.
import { createSnapshot } from './update-snapshot.mjs';
import { swapAppForSyntheticFixture } from './update-swap-experimental.mjs';

/** Snapshot first, then run fixture migration, then swap application directories.
 * A failed migration can leave the synthetic DB modified; backup and old app are
 * retained, and no automatic restore, cleanup, or restart occurs. */
export async function coordinateSyntheticUpdate({ installRoot, dataDir, backupParent, assertExclusive, migrateFixture }) {
  if (process.platform !== 'linux' || process.env.PUMPSTATION_SYNTHETIC_ONLY !== 'yes') throw new Error('Linux synthetic-only coordinator');
  if (typeof assertExclusive !== 'function' || typeof migrateFixture !== 'function') throw new Error('fixture callbacks required');
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  const snapshot = await createSnapshot({ sourceDir: dataDir, backupParent, assertExclusive });
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  await migrateFixture();
  if (await assertExclusive() !== true) throw new Error('fixture exclusive assertion refused');
  const swap = await swapAppForSyntheticFixture({ installRoot, protectedDirs: [dataDir, backupParent], assertSafe: assertExclusive });
  return Object.freeze({ snapshot, swap });
}
