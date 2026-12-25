// Linux synthetic filesystem tests only; not operational or Windows safety.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os'; import path from 'node:path';
import {activateSyntheticClone} from '../scripts/update-fixture-activation.mjs';
if(process.platform!=='linux'){console.log('SKIP | Linux-only fixture');process.exit(0)}
process.env.PUMPSTATION_SYNTHETIC_ONLY='yes';
const base=await mkdtemp(path.join(os.tmpdir(),'pump-activation-fixture-'));
async function fixture(name){
  const root=path.join(base,name), data=path.join(root,'data');
  for(const d of [path.join(root,'app'),path.join(root,'app.staged'),path.join(data,'db'),path.join(data,'db.staged')]) await mkdir(d,{recursive:true});
  for(const [file,text] of [['app/version','old app'],['app.staged/version','new app'],['data/db/value','old db'],['data/db.staged/value','new db'],['data/report.txt','original report'],['Pumpstation.lnk','original shortcut']]) await writeFile(path.join(root,...file.split('/')),text);
  return {installRoot:root,dataDir:data,assertExclusive:async()=>true};
}
async function value(root,rel){return readFile(path.join(root,...rel.split('/')),'utf8')}
try {
  const good=await fixture('good'); const result=await activateSyntheticClone(good);
  assert.equal(await value(good.installRoot,'app/version'),'new app'); assert.equal(await value(good.installRoot,'app.previous/version'),'old app');
  assert.equal(await value(good.installRoot,'data/db/value'),'new db'); assert.equal(await value(good.installRoot,'data/db.previous/value'),'old db');
  assert.equal(await value(good.installRoot,'data/report.txt'),'original report'); assert.equal(await value(good.installRoot,'Pumpstation.lnk'),'original shortcut');
  assert.deepEqual((await readFile(result.journalPath,'utf8')).trim().split('\n').map(s=>JSON.parse(s).event),['prepared','old_db_intent','old_db_done','new_db_intent','new_db_done','old_app_intent','old_app_done','new_app_intent','new_app_done']);
  await assert.rejects(()=>activateSyntheticClone(good),/ENOENT|marker exists/);
  const scenarios=[
    {n:2, present:['app/version','app.staged/version','data/db/value','data/db.staged/value'], absent:['data/db.previous']},
    {n:3, present:['app/version','app.staged/version','data/db.previous/value','data/db.staged/value'], absent:['data/db']},
    {n:4, present:['app/version','app.staged/version','data/db.previous/value','data/db/value'], absent:['app.previous']},
    {n:5, present:['app.previous/version','app.staged/version','data/db.previous/value','data/db/value'], absent:['app']},
  ];
  for(const {n,present,absent} of scenarios){
    const f=await fixture(`failure-${n}`); let calls=0;
    await assert.rejects(()=>activateSyntheticClone({...f,assertExclusive:async()=>++calls<n}),/assertion refused/);
    for(const p of present) assert((await value(f.installRoot,p)).length>0,p);
    const names=await readdir(f.installRoot); assert(names.includes('.experimental-activation.lock') && names.includes('.experimental-activation.journal'));
    for(const p of absent) await assert.rejects(()=>readdir(path.join(f.installRoot,...p.split('/'))),{code:'ENOENT'});
    assert.equal(await value(f.installRoot,'data/report.txt'),'original report'); assert.equal(await value(f.installRoot,'Pumpstation.lnk'),'original shortcut');
  }
  const collision=await fixture('collision');await mkdir(path.join(collision.dataDir,'db.previous'));
  await assert.rejects(()=>activateSyntheticClone(collision),/marker exists/);
  assert.equal(await value(collision.installRoot,'data/db/value'),'old db');
  console.log('PASS | isolated clone activation: retains old app/DB and reports; fail-closed markers at 4 interruption positions');
  console.log('NOT atomic, no auto rollback, Windows process/exclusivity/crash durability unverified.');
}finally{await rm(base,{recursive:true,force:true});}
