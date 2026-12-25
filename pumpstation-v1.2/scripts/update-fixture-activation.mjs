// Linux SYNTHETIC FIXTURES ONLY. Experimental multi-directory activation.
// NOT a Windows updater: caller assertions do not prove exclusivity; no process
// control, authentication, filesystem/Windows crash durability, rollback,
// shortcut management, or data/ACL protection is implemented. NEVER use on
// operational data. Interrupted steps can leave the fixture without an app/DB.
import { randomBytes } from 'node:crypto';
import { lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
async function existingDir(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('absolute directory required');
  const resolved=path.resolve(p); let current=resolved;
  for (;;) {
    const info=await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('link or non-directory in path');
    const next=path.dirname(current); if(next===current) break; current=next;
  }
  if ((await realpath(resolved)) !== resolved) throw new Error('directory alias');
  return resolved;
}
async function missing(p) {try{await lstat(p); return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
function inside(parent,child) {const r=path.relative(parent,child); return !r || (r!=='..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));}
async function writeEntry(handle,event) {await handle.writeFile(`${JSON.stringify({event})}\n`); await handle.sync();}

/** Activate prepared copies by separate directory renames. This is NOT atomic
 * across app and DB. On any failure, do not restart or auto-rollback; retain
 * every directory and markers for later inspection. Caller is responsible for
 * a completely isolated synthetic tree, verified backup and exclusive stop. */
export async function activateSyntheticClone({ installRoot, dataDir, assertExclusive, onCheckpoint }) {
  if (process.platform!=='linux' || process.env.PUMPSTATION_SYNTHETIC_ONLY!=='yes') throw new Error('Linux synthetic-only activation');
  if (typeof assertExclusive!=='function') throw new Error('fixture assertion required');
  if (onCheckpoint !== undefined && typeof onCheckpoint !== 'function') throw new Error('invalid synthetic checkpoint');
  // Test hook permits the parent to kill the child at precise points; this
  // does not make the multi-directory transaction atomic or durable.
  const checkpoint = async name => { if (onCheckpoint) await onCheckpoint(name); };
  const root=await existingDir(installRoot), data=await existingDir(dataDir);
  if (root===data || !inside(root,data)) throw new Error('fixture data must be a separate child directory of install root');
  const app=path.join(root,'app'), appStage=path.join(root,'app.staged'), appOld=path.join(root,'app.previous');
  const db=path.join(data,'db'), dbStage=path.join(data,'db.staged'), dbOld=path.join(data,'db.previous');
  const lockPath=path.join(root,'.experimental-activation.lock'), journalPath=path.join(root,'.experimental-activation.journal');
  if ([app,appStage,appOld].some(p=>inside(p,data)||inside(data,p))) throw new Error('app overlaps data');
  for(const p of [app,appStage,db,dbStage]) await existingDir(p);
  for(const p of [appOld,dbOld,lockPath,journalPath]) if(!await missing(p)) throw new Error('previous directory or transaction marker exists');
  const appStat=await lstat(app), appStageStat=await lstat(appStage), dbStat=await lstat(db), dbStageStat=await lstat(dbStage);
  if(appStat.dev!==appStageStat.dev || dbStat.dev!==dbStageStat.dev) throw new Error('fixture swap requires same-filesystem directories');
  if(await assertExclusive()!==true) throw new Error('fixture exclusive assertion refused');
  const token=randomBytes(24).toString('hex'); const lock=await open(lockPath,'wx',0o600);
  let journal; let committed=false;
  try {
    await lock.writeFile(token); await lock.sync();
    journal=await open(journalPath,'wx',0o600); await writeEntry(journal,'prepared');
    await checkpoint('prepared');
    for(const [event,from,to] of [
      ['old_db',db,dbOld], ['new_db',dbStage,db], ['old_app',app,appOld], ['new_app',appStage,app],
    ]) {
      if(await assertExclusive()!==true) throw new Error('fixture exclusive assertion refused');
      await writeEntry(journal,`${event}_intent`);
      await checkpoint(`${event}_intent`);
      await rename(from,to);
      await checkpoint(`${event}_renamed`);
      await writeEntry(journal,`${event}_done`);
      await checkpoint(`${event}_done`);
    }
    committed=true;
  } finally { if(journal) await journal.close(); await lock.close(); }
  if(committed) {
    if(await readFile(lockPath,'utf8')!==token) throw new Error('transaction lock changed; not removed');
    await unlink(lockPath);
  }
  return Object.freeze({app,appOld,db,dbOld,journalPath});
}
