// Experimental recovery for Linux SYNTHETIC fixtures ONLY. NOT an operational
// updater. No real OS-exclusive lease, write-history proof, release trust,
// Windows filesystem behavior, access control or crash durability is provided.
// Never run on real station data. A failed attempt intentionally leaves markers.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,open,readFile,readdir,realpath,rename} from 'node:fs/promises';
import path from 'node:path';
import {verifyExperimentalSnapshot} from './update-snapshot-restore.mjs';

const EVENTS=['prepared','old_db_intent','old_db_done','new_db_intent','new_db_done','old_app_intent','old_app_done','new_app_intent','new_app_done'];
async function directory(input){
  if(typeof input!=='string'||!path.isAbsolute(input))throw new Error('absolute directory required');
  const resolved=path.resolve(input); let current=resolved;
  for(;;){const s=await lstat(current);if(!s.isDirectory()||s.isSymbolicLink())throw new Error('link or non-directory');const next=path.dirname(current);if(next===current)break;current=next;}
  if(await realpath(resolved)!==resolved)throw new Error('path alias');return resolved;
}
async function kind(p){try{const s=await lstat(p);if(s.isSymbolicLink())throw new Error('link not allowed');return s.isDirectory()?'dir':s.isFile()?'file':'other';}catch(e){if(e.code==='ENOENT')return 'missing';throw e;}}
async function hash(file){const h=createHash('sha256');for await(const c of createReadStream(file))h.update(c);return h.digest('hex');}
async function inventory(root){
  await directory(root);const out=[];
  async function walk(base,rel=''){
    for(const e of (await readdir(base,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const next=rel?`${rel}/${e.name}`:e.name, file=path.join(base,e.name),s=await lstat(file);
      if(s.isSymbolicLink())throw new Error('DB tree has a link');
      if(s.isDirectory()){out.push([next,'dir']);await walk(file,next);}
      else if(s.isFile())out.push([next,'file',s.size,await hash(file)]);
      else throw new Error('unsupported DB tree entry');
    }
  }
  await walk(root);return JSON.stringify(out);
}
async function record(handle,event){await handle.writeFile(`${JSON.stringify({event})}\n`);await handle.sync();}
/** Recover old fixture files after an INCOMPLETE activation, never after the
 * completed activation event. Checks old DB content against a verified snapshot.
 * Both assertions are supplied by test code and are not proof on a real system.
 * No automatic restart or marker deletion occurs after recovery. */
export async function recoverSyntheticActivation({installRoot,dataDir,snapshotRoot,assertExclusive,assertNoNewWrites,validateOldApp}){
  if(process.platform!=='linux'||process.env.PUMPSTATION_SYNTHETIC_ONLY!=='yes')throw new Error('Linux synthetic-only recovery');
  if([assertExclusive,assertNoNewWrites,validateOldApp].some(f=>typeof f!=='function'))throw new Error('fixture callbacks required');
  const root=await directory(installRoot),data=await directory(dataDir),snapshot=await directory(snapshotRoot);
  if(path.dirname(data)!==root)throw new Error('fixture data must be a direct child of install root');
  const app=path.join(root,'app'),appOld=path.join(root,'app.previous'),appStage=path.join(root,'app.staged'),appFailed=path.join(root,'app.failed');
  const db=path.join(data,'db'),dbOld=path.join(data,'db.previous'),dbStage=path.join(data,'db.staged'),dbFailed=path.join(data,'db.failed');
  const activationLock=path.join(root,'.experimental-activation.lock'),activationJournal=path.join(root,'.experimental-activation.journal');
  const recoveryLock=path.join(root,'.experimental-recovery.lock'),recoveryJournal=path.join(root,'.experimental-recovery.journal');
  for(const p of [activationLock,activationJournal])if(await kind(p)!=='file')throw new Error('missing activation marker');
  for(const p of [recoveryLock,recoveryJournal,appFailed,dbFailed])if(await kind(p)!=='missing')throw new Error('recovery marker or failed directory exists');
  const lockInfo=await lstat(activationLock), journalInfo=await lstat(activationJournal);
  if(lockInfo.size!==48||journalInfo.size<1||journalInfo.size>16384||!/^[a-f0-9]{48}$/.test(await readFile(activationLock,'utf8')))throw new Error('invalid activation marker');
  let events;try{events=(await readFile(activationJournal,'utf8')).trim().split('\n').map(line=>JSON.parse(line).event);}catch{throw new Error('invalid activation journal');}
  if(!events.length||events.length>=EVENTS.length||events.some((e,i)=>e!==EVENTS[i]))throw new Error('activation journal incomplete or unsafe to recover');
  const state=await Promise.all([app,appOld,appStage,db,dbOld,dbStage].map(kind));
  if(state.some(s=>s!=='dir'&&s!=='missing'))throw new Error('ambiguous activation paths');
  const [a,ao,as,d,old,ds]=state;
  if(as!=='dir'||!((a==='dir'&&ao==='missing')||(a==='missing'&&ao==='dir')))throw new Error('ambiguous fixture app state');
  if(!((d==='dir'&&old==='missing'&&ds==='dir')||(d==='missing'&&old==='dir'&&ds==='dir')||(d==='dir'&&old==='dir'&&ds==='missing')))throw new Error('ambiguous fixture DB state');
  // This fixture handles only prefixes before the new app is activated.
  if(events.includes('new_app_done'))throw new Error('new app may have accepted writes');
  if(await assertExclusive()!==true||await assertNoNewWrites()!==true)throw new Error('fixture safety assertion refused');
  await verifyExperimentalSnapshot(snapshot);
  const backupDb=path.join(snapshot,'data','db');
  const oldDb=old==='dir'?dbOld:db;
  if(await inventory(backupDb)!==await inventory(oldDb))throw new Error('old DB differs from snapshot');
  const oldApp=ao==='dir'?appOld:app;
  if(await validateOldApp(oldApp)!==true)throw new Error('old app validation failed');
  const recoveryGuard=await open(recoveryLock,'wx',0o600);let journal;
  try{
    await recoveryGuard.writeFile('SYNTHETIC ONLY\n');await recoveryGuard.sync();
    journal=await open(recoveryJournal,'wx',0o600);await record(journal,'prepared');
    const step=async(event,from,to)=>{
      if(await assertExclusive()!==true||await assertNoNewWrites()!==true)throw new Error('fixture safety assertion refused');
      await record(journal,`${event}_intent`);await rename(from,to);await record(journal,`${event}_done`);
    };
    if(old==='dir'){
      if(d==='dir')await step('preserve_candidate_db',db,dbFailed);
      await step('restore_old_db',dbOld,db);
    }
    if(ao==='dir')await step('restore_old_app',appOld,app);
    await record(journal,'old_paths_restored');
  }finally{if(journal)await journal.close();await recoveryGuard.close();}
  return Object.freeze({restored:true,canRestart:false,oldApp:app,oldDb:db});
}
