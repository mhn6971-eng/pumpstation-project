// Synthetic Linux fixtures, not Windows or production updater tests.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { coordinateSyntheticUpdate as run } from '../scripts/update-fixture-coordinator.mjs';
if (process.platform !== 'linux') { console.log('SKIP | coordinator fixture test only supports Linux'); process.exit(0); }
process.env.PUMPSTATION_SYNTHETIC_ONLY = 'yes';
const base = await mkdtemp(path.join(os.tmpdir(), 'pump-fixture-update-'));
async function fixture(name) {
  const root = path.join(base, name);
  for (const d of ['app','app.staged','data','backups']) await mkdir(path.join(root,d), {recursive:true});
  await writeFile(path.join(root,'app/version'), 'old');
  await writeFile(path.join(root,'app.staged/version'), 'new');
  await writeFile(path.join(root,'data/db'), 'old data');
  return { installRoot:root, dataDir:path.join(root,'data'), backupParent:path.join(root,'backups'), assertExclusive:async()=>true,
    migrateFixture:async()=>writeFile(path.join(root,'data/db'),'migrated data') };
}
try {
  const f = await fixture('success');
  const result = await run(f);
  assert.equal(await readFile(path.join(result.snapshot.dataDir,'db'),'utf8'),'old data');
  assert.equal(await readFile(path.join(f.dataDir,'db'),'utf8'),'migrated data');
  assert.equal(await readFile(path.join(f.installRoot,'app/version'),'utf8'),'new');
  assert.equal(await readFile(path.join(f.installRoot,'app.previous/version'),'utf8'),'old');
  const noLease = await fixture('no-lease');
  await assert.rejects(()=>run({...noLease,assertExclusive:async()=>false}),/exclusive assertion/);
  assert.deepEqual(await readdir(noLease.backupParent), []);
  assert.equal(await readFile(path.join(noLease.installRoot,'app/version'),'utf8'),'old');
  const broken = await fixture('migration-failure');
  await assert.rejects(()=>run({...broken,migrateFixture:async()=>{await writeFile(path.join(broken.dataDir,'db'),'partially migrated'); throw new Error('failure injection');}}),/failure injection/);
  assert.equal(await readFile(path.join(broken.installRoot,'app/version'),'utf8'),'old');
  assert.equal(await readFile(path.join(broken.installRoot,'app.staged/version'),'utf8'),'new');
  const snapshots = await readdir(broken.backupParent);
  assert.equal(snapshots.length,1);
  assert.equal(await readFile(path.join(broken.backupParent,snapshots[0],'data/db'),'utf8'),'old data');
  console.log('PASS | synthetic coordinator: verified copy precedes migration, no swap on migration failure, backup retained');
  console.log('NOT proof of Windows process ownership, interruption recovery or operational safety.');
} finally { await rm(base,{recursive:true,force:true}); }
