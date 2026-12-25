// Linux synthetic-only: kills ONLY a direct child spawned by this test. The
// test fixture is deleted afterwards. Not an operational updater or power-loss
// test. No real installation, data or process may be used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activateSyntheticClone } from '../scripts/update-fixture-activation.mjs';
import { recoverSyntheticActivation } from '../scripts/update-fixture-recovery.mjs';
import { createSnapshot } from '../scripts/update-snapshot.mjs';
if(process.platform!=='linux'||process.env.PUMPSTATION_SYNTHETIC_ONLY!=='yes')throw new Error('Linux synthetic-only opt-in required');
const self=fileURLToPath(import.meta.url);
if(process.argv[2]==='--child'){
  const [root,point]=process.argv.slice(3);
  if(!root||!path.isAbsolute(root)||!root.startsWith(path.join(os.tmpdir(),'pump-crash-fixture-'))||!process.send)throw new Error('invalid child fixture');
  await activateSyntheticClone({installRoot:root,dataDir:path.join(root,'data'),assertExclusive:async()=>true,
    onCheckpoint:async name=>{
      if(name!==point)return;
      // Inform parent only after this point is reached. Remain alive until the
      // parent sends SIGKILL; never simulate a successful cleanup.
      await new Promise((resolve,reject)=>process.send({point:name},error=>error?reject(error):resolve()));
      await new Promise(()=>{});
    }});
  throw new Error('requested checkpoint not reached');
}
const base=await mkdtemp(path.join(os.tmpdir(),'pump-crash-fixture-'));
const points=['prepared',...['old_db','new_db','old_app','new_app'].flatMap(event=>[`${event}_intent`,`${event}_renamed`,`${event}_done`])];
async function exists(p){try{await stat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function findValue(root,candidates,value){
  const matches=[];
  for(const p of candidates){const f=path.join(root,...p.split('/'),'value');if(await exists(f)&&await readFile(f,'utf8')===value)matches.push(p)}
  assert.equal(matches.length,1,`${value} retained exactly once among candidate paths`);
}
async function killAt(root,point){
  const child=spawn(process.execPath,[self,'--child',root,point],{env:{...process.env,PUMPSTATION_SYNTHETIC_ONLY:'yes'},stdio:['ignore','pipe','pipe','ipc']});
  let log='';child.stderr.on('data',b=>log+=b);child.stdout.on('data',b=>log+=b);
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
  const reached=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(`timed out at ${point}: ${log.slice(-2000)}`)),10000);
    child.once('message',m=>{clearTimeout(timer);m?.point===point?resolve():reject(new Error('wrong checkpoint'));});
    child.once('exit',()=>{clearTimeout(timer);reject(new Error(`child exited before ${point}: ${log.slice(-2000)}`));});
  });
  try{await reached;assert.equal(child.kill('SIGKILL'),true);const result=await exited;assert.equal(result.signal,'SIGKILL');}
  finally{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}}
}
try{
  let restored=0,blocked=0;
  for(const point of points){
    const root=path.join(base,point),data=path.join(root,'data'),backup=path.join(base,`${point}-backups`);
    for(const dir of [path.join(root,'app'),path.join(root,'app.staged'),path.join(data,'db'),path.join(data,'db.staged'),backup])await mkdir(dir,{recursive:true});
    for(const [p,v] of [['app/value','old app'],['app.staged/value','new app'],['data/db/value','old db'],['data/db.staged/value','new db'],['data/report.txt','old report'],['Pumpstation.lnk','shortcut']])await writeFile(path.join(root,...p.split('/')),v);
    const snapshot=await createSnapshot({sourceDir:data,backupParent:backup,assertExclusive:async()=>true});
    await killAt(root,point);
    assert((await readdir(root)).includes('.experimental-activation.lock'),'crash leaves lock');
    for(const [paths,value] of [[['app','app.previous'],'old app'],[['app','app.staged'],'new app'],[['data/db','data/db.previous'],'old db'],[['data/db','data/db.staged'],'new db']])await findValue(root,paths,value);
    assert.equal(await readFile(path.join(root,'data/report.txt'),'utf8'),'old report');
    assert.equal(await readFile(path.join(root,'Pumpstation.lnk'),'utf8'),'shortcut');
    assert.equal(await readFile(path.join(snapshot.dataDir,'db/value'),'utf8'),'old db');
    const options={installRoot:root,dataDir:data,snapshotRoot:snapshot.root,assertExclusive:async()=>true,assertNoNewWrites:async()=>true,validateOldApp:async p=>(await readFile(path.join(p,'value'),'utf8'))==='old app'};
    if(point==='new_app_renamed'||point==='new_app_done'){
      // Once the new app is in place, this fixture deliberately cannot infer
      // whether it has run or taken writes; preserve paths and refuse recovery.
      await assert.rejects(()=>recoverSyntheticActivation(options));blocked++;
      await findValue(root,['app','app.previous'],'old app');await findValue(root,['data/db','data/db.previous'],'old db');
      await findValue(root,['app','app.staged'],'new app');await findValue(root,['data/db','data/db.staged'],'new db');
      assert(!(await readdir(root)).includes('.experimental-recovery.lock'));
    }else{
      const r=await recoverSyntheticActivation(options);assert.equal(r.restored,true);assert.equal(r.canRestart,false);restored++;
      assert.equal(await readFile(path.join(root,'app/value'),'utf8'),'old app');assert.equal(await readFile(path.join(data,'db/value'),'utf8'),'old db');
      await findValue(root,['app.staged'],'new app');await findValue(root,['data/db.staged','data/db.failed'],'new db');
    }
  }
  assert.equal(restored,11);assert.equal(blocked,2);
  console.log('PASS | SIGKILL of direct synthetic child at 13 synchronized activation points: old and new files retained; 11 controlled recoveries, 2 refused');
  console.log('NOT power loss, Windows, real process ownership, writes during activation, or operational crash recovery.');
}finally{await rm(base,{recursive:true,force:true});}
