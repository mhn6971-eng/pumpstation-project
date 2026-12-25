// Isolated filesystem tests: no real station data or Windows durability claims.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {publishBackupFile} from '../src/lib/backup-file.ts';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'pump-backup-file-test-'));
const stamp='1405-08-13_12-34-56';
const sha=(v)=>createHash('sha256').update(v).digest('hex');
const fileBytes=Buffer.from('{"synthetic":"data"}');
const token=(n)=>n.toString(16).padStart(32,'0');
try {
  const results=await Promise.all(Array.from({length:24},(_,i)=>publishBackupFile(root,Buffer.from(`synthetic-${i}`),stamp)));
  assert.equal(new Set(results.map(x=>x.file)).size,24);
  for(const r of results){const bytes=await fs.readFile(r.file);const checksum=(await fs.readFile(r.file+'.sha256','utf8')).trim();assert.equal(sha(bytes),checksum);}
  const original=await publishBackupFile(root,fileBytes,stamp,fs,()=>token(1));
  await assert.rejects(publishBackupFile(root,Buffer.from('must not overwrite'),stamp,fs,()=>token(1)),{code:'EEXIST'});
  assert.deepEqual(await fs.readFile(original.file),fileBytes);assert.equal((await fs.readFile(original.file+'.sha256','utf8')).trim(),sha(fileBytes));
  const failedDir=path.join(root,'failure');await fs.mkdir(failedDir);
  const secondLinkFails={...fs,link:async(a,b)=>{if(b.endsWith('.json'))throw Object.assign(new Error('synthetic fail'),{code:'EIO'});return fs.link(a,b)}};
  await assert.rejects(publishBackupFile(failedDir,fileBytes,stamp,secondLinkFails,()=>token(2)),{code:'EIO'});
  assert.deepEqual(await fs.readdir(failedDir),[]);
  const unsupported={...fs,link:async()=>{throw Object.assign(new Error('no hardlinks'),{code:'ENOTSUP'})}};
  await assert.rejects(publishBackupFile(failedDir,fileBytes,stamp,unsupported,()=>token(3)),{code:'ENOTSUP'});
  assert.deepEqual(await fs.readdir(failedDir),[]);
  const corruptRead={...fs,readFile:async(...args)=>String(args[0]).endsWith('.tmp')?Buffer.from('corrupted'):fs.readFile(...args)};
  await assert.rejects(publishBackupFile(failedDir,fileBytes,stamp,corruptRead,()=>token(4)),/هش/);
  assert.deepEqual(await fs.readdir(failedDir),[]);
  // A preexisting JSON with absent checksum is never overwritten/deleted.
  const preexisting=path.join(failedDir,`pumpstation-${stamp}-${token(5)}.json`);
  await fs.writeFile(preexisting,'untouched');
  await assert.rejects(publishBackupFile(failedDir,fileBytes,stamp,fs,()=>token(5)),{code:'EEXIST'});
  assert.equal(await fs.readFile(preexisting,'utf8'),'untouched');
  assert.deepEqual(await fs.readdir(failedDir),[path.basename(preexisting)]);
  // Abrupt process exit after either publication step; this is not a power-loss test.
  const moduleUrl=pathToFileURL(path.resolve('src/lib/backup-file.ts')).href;
  for(const point of ['hash','json']){
    const dir=path.join(root,`crash-${point}`);await fs.mkdir(dir);
    const program=`import * as f from 'node:fs/promises';import {publishBackupFile} from ${JSON.stringify(moduleUrl)};const ops={...f,link:async(a,b)=>{await f.link(a,b);if((process.argv[2]==='hash'&&b.endsWith('.sha256'))||(process.argv[2]==='json'&&b.endsWith('.json')))process.exit(86)}};await publishBackupFile(process.argv[1],Buffer.from('fixture'),${JSON.stringify(stamp)},ops,()=>${JSON.stringify(token(6))});`;
    const child=spawnSync(process.execPath,['--input-type=module','-e',program,dir,point],{encoding:'utf8'});assert.equal(child.status,86,child.stderr);
    const entries=await fs.readdir(dir),jsons=entries.filter(n=>!n.startsWith('.')&&n.endsWith('.json'));
    if(point==='hash')assert.equal(jsons.length,0);
    else {assert.equal(jsons.length,1);const data=await fs.readFile(path.join(dir,jsons[0]));const checksum=(await fs.readFile(path.join(dir,jsons[0]+'.sha256'),'utf8')).trim();assert.equal(sha(data),checksum);}
  }
  console.log('PASS | 24 parallel unique files, hashes, no overwrite, failed publication cleanup, unsupported links, corrupted readback and abrupt process exit');
} finally {await fs.rm(root,{recursive:true,force:true});}
