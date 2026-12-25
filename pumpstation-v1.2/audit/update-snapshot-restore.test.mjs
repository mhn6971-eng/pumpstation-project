// Synthetic files only. This does not test Windows, PGlite or OS-level leases.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSnapshot } from '../scripts/update-snapshot.mjs';
import { restoreExperimentalSnapshotCopy as restore, verifyExperimentalSnapshot as verify } from '../scripts/update-snapshot-restore.mjs';
const base = await mkdtemp(path.join(os.tmpdir(),'pump-restore-fixture-'));
const source = path.join(base,'data'), backupParent = path.join(base,'backup'), targetParent = path.join(base,'recovered');
try {
  for (const p of [source,backupParent,targetParent]) await mkdir(p);
  await mkdir(path.join(source,'گزارش')); await mkdir(path.join(source,'empty'));
  await writeFile(path.join(source,'database'),Buffer.from([0,1,254,255]));
  await writeFile(path.join(source,'گزارش','file.txt'),'synthetic');
  const snap = await createSnapshot({sourceDir:source,backupParent,assertExclusive:async()=>true});
  assert.deepEqual(await verify(snap.root),{fileCount:2,directoryCount:2});
  await assert.rejects(()=>restore({snapshotRoot:snap.root,targetParent:backupParent}),/overlap/);
  const copy = await restore({snapshotRoot:snap.root,targetParent});
  assert.equal(copy.fileCount,2);
  assert.deepEqual(await readFile(path.join(copy.dataDir,'database')),await readFile(path.join(source,'database')));
  assert.equal(await readFile(path.join(copy.dataDir,'گزارش','file.txt'),'utf8'),'synthetic');
  assert.equal((await readdir(path.join(copy.dataDir,'empty'))).length,0);
  assert.equal(JSON.parse(await readFile(path.join(copy.root,'COMPLETE.json'),'utf8')).files,2);
  const second = await restore({snapshotRoot:snap.root,targetParent});
  assert.notEqual(second.root,copy.root,'never overwrites a previous copy');
  const snapshotFile = path.join(snap.dataDir,'database');
  const originalBytes = await readFile(snapshotFile);
  await writeFile(snapshotFile,'bad');
  await assert.rejects(()=>verify(snap.root),/file mismatch/);
  const before = await readdir(targetParent);
  await assert.rejects(()=>restore({snapshotRoot:snap.root,targetParent}),/file mismatch/);
  assert.deepEqual(await readdir(targetParent),before,'corrupt source rejected before destination creation');
  await writeFile(snapshotFile,originalBytes);
  await writeFile(path.join(snap.dataDir,'unlisted'),'not in manifest');
  await assert.rejects(()=>verify(snap.root),/file mismatch/);
  await rm(path.join(snap.dataDir,'unlisted'));
  const manifestFile = path.join(snap.root,'manifest.json'); const raw = await readFile(manifestFile);
  const bad = JSON.parse(raw); bad.files[0].path='../escape';
  await writeFile(manifestFile,JSON.stringify(bad));
  await assert.rejects(()=>verify(snap.root),/invalid snapshot path/);
  await writeFile(manifestFile,raw);
  const dup = JSON.parse(raw); dup.files.push({...dup.files[0],path:dup.files[0].path.toUpperCase()});
  await writeFile(manifestFile,JSON.stringify(dup));
  await assert.rejects(()=>verify(snap.root),/duplicate/);
  await writeFile(manifestFile,raw);
  let linked=false;
  try { await symlink(snapshotFile,path.join(snap.dataDir,'unexpected-link'),'file'); linked=true; }
  catch(e) { if(process.platform!=='win32'||!['EPERM','EACCES'].includes(e.code)) throw e; }
  if(linked) await assert.rejects(()=>verify(snap.root),/link/);
  assert.deepEqual(await readFile(path.join(source,'database')),originalBytes,'original source remains intact');
  console.log('PASS | experimental snapshot verification and separate restore: corruption, traversal, duplicate paths, extra files, links, no overwrite');
  console.log('NOT proof of Windows ACL, PGlite compatibility, source authenticity or safe operational recovery.');
} finally { await rm(base,{recursive:true,force:true}); }
