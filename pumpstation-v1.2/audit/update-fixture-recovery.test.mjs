// Synthetic Linux tests only. Real Windows exclusive ownership is not provided.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {createSnapshot} from '../scripts/update-snapshot.mjs';
import {activateSyntheticClone} from '../scripts/update-fixture-activation.mjs';
import {recoverSyntheticActivation} from '../scripts/update-fixture-recovery.mjs';
if(process.platform!=='linux'){console.log('SKIP | Linux fixture only');process.exit(0)}
process.env.PUMPSTATION_SYNTHETIC_ONLY='yes';
const base=await mkdtemp(path.join(os.tmpdir(),'pump-recover-fixture-'));
async function fixture(name){
  const root=path.join(base,name),data=path.join(root,'data'),backup=path.join(base,`${name}-backups`);
  for(const d of [path.join(root,'app'),path.join(root,'app.staged'),path.join(data,'db'),path.join(data,'db.staged'),backup])await mkdir(d,{recursive:true});
  for(const [file,text] of [['app/version','old app'],['app.staged/version','new app'],['data/db/value','old db'],['data/db.staged/value','new db'],['data/report.txt','old report'],['Pumpstation.lnk','old shortcut']])await writeFile(path.join(root,...file.split('/')),text);
  const snapshot=await createSnapshot({sourceDir:data,backupParent:backup,assertExclusive:async()=>true});
  return {installRoot:root,dataDir:data,snapshotRoot:snapshot.root,assertExclusive:async()=>true,assertNoNewWrites:async()=>true,validateOldApp:async p=>(await readFile(path.join(p,'version'),'utf8'))==='old app'};
}
async function val(root,rel){return readFile(path.join(root,...rel.split('/')),'utf8')}
try{
  for(const n of [2,3,4,5]){
    const f=await fixture(`fail-${n}`);let checks=0;
    await assert.rejects(()=>activateSyntheticClone({...f,assertExclusive:async()=>++checks<n}),/assertion refused/);
    await assert.rejects(()=>recoverSyntheticActivation({...f,assertNoNewWrites:async()=>false}),/assertion refused/);
    const r=await recoverSyntheticActivation(f);assert.equal(r.restored,true);assert.equal(r.canRestart,false);
    assert.equal(await val(f.installRoot,'app/version'),'old app');assert.equal(await val(f.installRoot,'data/db/value'),'old db');
    assert.equal(await val(f.installRoot,'data/report.txt'),'old report');assert.equal(await val(f.installRoot,'Pumpstation.lnk'),'old shortcut');
    const newDb=n>=4?'data/db.failed/value':'data/db.staged/value';
    assert.equal(await val(f.installRoot,newDb),'new db');assert.equal(await val(f.installRoot,'app.staged/version'),'new app');
    assert((await readdir(f.installRoot)).includes('.experimental-recovery.lock'),'recovery marker retained');
    await assert.rejects(()=>recoverSyntheticActivation(f),/recovery marker/);
  }
  const bad=await fixture('bad-backup');let count=0;
  await assert.rejects(()=>activateSyntheticClone({...bad,assertExclusive:async()=>++count<4}),/assertion refused/);
  await writeFile(path.join(bad.dataDir,'db.previous/value'),'corrupted old db');
  await assert.rejects(()=>recoverSyntheticActivation(bad),/differs from snapshot/);
  assert.equal(await val(bad.installRoot,'data/db/value'),'new db');
  const done=await fixture('complete');await activateSyntheticClone(done);
  await assert.rejects(()=>recoverSyntheticActivation(done),/missing activation marker/);
  console.log('PASS | fixture recovery at four interruption points, retains candidate; blocks new-write assertion, corruption, repeat and completed activation');
  console.log('NOT proof of Windows, process ownership, write-history safety or operational recovery.');
}finally{await rm(base,{recursive:true,force:true});}
