// Isolated synthetic tree, no actual station or Windows OS safety proof.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectInstalledRc1 } from '../scripts/inspect-rc1-installation.mjs';
const workspace = await mkdtemp(path.join(os.tmpdir(), 'pump-inspect-'));
const root = path.join(workspace, 'Pumpstation-fixture');
const inside = (...p) => path.join(root, ...p);
const config = {
  appVersion: '1.4.35-rc.1', installRoot: root, appDir: inside('app'), runtimeDir: inside('runtime'),
  dataRoot: inside('data'), databaseDir: inside('data','Database'), processReportDir: inside('data','Process-Reports'),
  pmReportDir: inside('data','PM-Reports'), backupDir: inside('data','Backups'), catalogDir: inside('data','Backups','Attachments-Catalog'),
  archiveDir: inside('data','Backups','Cold-Archive'), mirrorDir: inside('data','Pumpstation-Mirror'), pgdumpDir: inside('data','Backups','Postgres-Dumps'),
  logDir: inside('data','Logs'), stateDir: inside('config'), rosterFile: inside('config','roster.local.json'),
  sessionSecretDir: inside('config','session-secret'), mirrorTokenFile: inside('config','mirror-token'),
};
async function put(name, value) { const f = inside(...name.split('/')); await mkdir(path.dirname(f), {recursive:true}); await writeFile(f, value); }
async function tree(dir) {
  const out = [];
  async function walk(base, rel = '') { for (const e of (await readdir(base,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
    const sub = path.join(rel,e.name), f = path.join(base,e.name);
    if (e.isDirectory()) { out.push(`d:${sub}`); await walk(f,sub); }
    else if (e.isFile()) out.push(`f:${sub}:${createHash('sha256').update(await readFile(f)).digest('hex')}`);
    else out.push(`link:${sub}`);
  }}
  await walk(dir); return out;
}
try {
  await put('config/install.json',JSON.stringify(config));
  await put('app/package.json',JSON.stringify({name:'pumpstation-monitoring',version:'1.4.35-rc.1'}));
  await put('app/scripts/serve.mjs','synthetic'); await put('app/.next/BUILD_ID','synthetic');
  await put('app/node_modules/next/dist/bin/next','synthetic'); await put('runtime/node.exe','synthetic');
  await put('data/Database/PG_VERSION','17'); await put('data/Database/synthetic-record','fake');
  await put('launch-pumpstation.ps1','synthetic'); await put('launch-pumpstation.vbs','synthetic');
  await put('Pumpstation.lnk','synthetic shortcut');
  const before = await tree(root);
  const result = await inspectInstalledRc1(root);
  assert.equal(result.structureChecked,true); assert.equal(result.canUpdate,false);
  assert.deepEqual(await tree(root),before,'inspection must be read-only');
  await put('config/install.json',JSON.stringify({...config, databaseDir:inside('app','data')}));
  await assert.rejects(()=>inspectInstalledRc1(root),/overlaps protected/);
  await put('config/install.json',JSON.stringify({...config, dataRoot:workspace}));
  await assert.rejects(()=>inspectInstalledRc1(root),/outside install root/);
  await put('config/install.json',JSON.stringify({...config, appVersion:'1.4.36-rc.1'}));
  await assert.rejects(()=>inspectInstalledRc1(root),/unsupported config version/);
  await put('config/install.json',JSON.stringify(config));
  await put('app/package.json',JSON.stringify({name:'pumpstation-monitoring',version:'1.4.36-rc.1'}));
  await assert.rejects(()=>inspectInstalledRc1(root),/application version mismatch/);
  await put('app/package.json',JSON.stringify({name:'pumpstation-monitoring',version:'1.4.35-rc.1'}));
  await rm(inside('runtime','node.exe'));
  await assert.rejects(()=>inspectInstalledRc1(root),/ENOENT/);
  await put('runtime/node.exe','synthetic');
  let linked = false;
  try { await symlink(workspace,inside('data','Logs'), 'dir'); linked = true; }
  catch (e) { if (process.platform !== 'win32' || !['EPERM','EACCES'].includes(e.code)) throw e; }
  if (linked) await assert.rejects(()=>inspectInstalledRc1(root),/symbolic link or junction/);
  console.log('PASS | read-only RC1 structure inspection, no modification, versions, paths, links');
  console.log('NOT proof of stopped processes, safe data copy, Windows runtime behavior, or permission to update.');
} finally { await rm(workspace,{recursive:true,force:true}); }
