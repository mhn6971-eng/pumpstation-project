// Synthetic files only. This is not Windows, PGlite or production-update proof.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareSyntheticClone } from '../scripts/update-fixture-prepare.mjs';
if (process.platform !== 'linux') { console.log('SKIP | fixture requires Linux'); process.exit(0); }
process.env.PUMPSTATION_SYNTHETIC_ONLY='yes';
const root=await mkdtemp(path.join(os.tmpdir(),'pump-clone-fixture-'));
try {
  const data=path.join(root,'data'), backups=path.join(root,'backup'), clones=path.join(root,'clones');
  for(const d of [data,backups,clones]) await mkdir(d);
  await writeFile(path.join(data,'database'),'old data');
  const base={dataDir:data,backupParent:backups,cloneParent:clones,assertExclusive:async()=>true,
    migrateClone:async d=>writeFile(path.join(d,'database'),'migrated copy'),
    validateClone:async d=>(await readFile(path.join(d,'database'),'utf8'))==='migrated copy'};
  const result=await prepareSyntheticClone(base);
  assert.equal(result.canActivate,false);
  assert.equal(await readFile(path.join(data,'database'),'utf8'),'old data');
  assert.equal(await readFile(path.join(result.snapshot.dataDir,'database'),'utf8'),'old data');
  assert.equal(await readFile(path.join(result.clone.dataDir,'database'),'utf8'),'migrated copy');
  const backupCount=(await readdir(backups)).length;
  await assert.rejects(()=>prepareSyntheticClone({...base,assertExclusive:async()=>false}),/exclusive assertion/);
  assert.equal((await readdir(backups)).length,backupCount);
  await assert.rejects(()=>prepareSyntheticClone({...base,migrateClone:async d=>{await writeFile(path.join(d,'database'),'partial copy');throw new Error('synthetic migration failed');}}),/synthetic migration failed/);
  assert.equal(await readFile(path.join(data,'database'),'utf8'),'old data');
  await assert.rejects(()=>prepareSyntheticClone({...base,validateClone:async()=>false}),/validation failed/);
  assert.equal(await readFile(path.join(data,'database'),'utf8'),'old data');
  assert.equal((await readdir(backups)).length,backupCount+2,'failed migrations/validation keep snapshots');
  console.log('PASS | clone preparation fixture: backup, migrate and validate only a clone; failures leave synthetic original unchanged');
  console.log('NOT proof of callback isolation, process ownership, Windows or production update safety.');
} finally {await rm(root,{recursive:true,force:true});}
