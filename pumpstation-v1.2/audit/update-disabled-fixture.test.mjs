// SYNTHETIC ONLY: creates and destroys a disposable Linux fixture. Never use
// real station paths, existing servers, credentials or databases.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.platform !== 'linux' || process.env.PUMPSTATION_SYNTHETIC_ONLY !== 'yes') throw new Error('Linux synthetic-only test');
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = await mkdtemp(path.join(os.tmpdir(), 'pump-update-disabled-'));
const data = path.join(work,'data'), config=path.join(work,'config');
await mkdir(data);await mkdir(config);
const roster=JSON.parse(await readFile(path.join(app,'data/roster.sample.json'),'utf8'));
for(const row of roster.roster)row.pin=({A:'1111',B:'2222',C:'3333',admin:'4444'})[row.key];
await writeFile(path.join(config,'roster.local.json'),JSON.stringify(roster));
const launcher=path.join(work,'launch-pumpstation.ps1');await writeFile(launcher,'fixture launcher, do not change');
const fakeApp=path.join(work,'app');await mkdir(fakeApp);await writeFile(path.join(fakeApp,'package.json'),'{"version":"1.0.0"}');
const agent=path.join(work,'.pumpstation-update-agent','uploads');await mkdir(agent,{recursive:true});
const stageId='11111111-1111-4111-8111-111111111111';
const archive=path.join(agent,`${stageId}.zip`);await writeFile(archive,'synthetic retained upload');
const statusText=JSON.stringify({phase:'staged',message:'synthetic staged archive',stageId,version:'9.9.9',sha256:'a'.repeat(64)});
await writeFile(path.join(data,'status.json'),statusText);
const secret='synthetic-stop-token-123456789';
const env={...process.env, NODE_ENV:'production', DATABASE_URL:'', PGLITE_RELAXED:'0', ALLOW_DEMO_DATA:'0',ALLOW_SAMPLE_ROSTER:'',
  PGLITE_DATA_DIR:path.join(data,'db'),BACKUP_DIR:path.join(data,'backups'),CATALOG_DIR:path.join(data,'catalog'),ARCHIVE_DIR:path.join(data,'archive'),
  MIRROR_DIR:path.join(data,'mirror'),PGDUMP_DIR:path.join(data,'pgdump'),PROCESS_REPORT_DIR:path.join(data,'process-reports'),PM_REPORT_DIR:path.join(data,'pm-reports'),
  ROSTER_FILE:path.join(config,'roster.local.json'),SESSION_SECRET_DIR:path.join(config,'session-secret'),MIRROR_TOKEN_FILE:path.join(config,'mirror-token'),
  PUMPSTATION_HOME:work,PUMPSTATION_APP_DIR:fakeApp,PUMPSTATION_DATA_ROOT:data,PUMPSTATION_LAUNCHER:launcher,PUMPSTATION_LAUNCHER_KIND:'powershell',
  PUMPSTATION_UPDATE_STOP_TOKEN:secret,PUMPSTATION_UPDATE_STATUS_FILE:path.join(data,'status.json'),PUMPSTATION_UPDATE_LOG_FILE:path.join(data,'update.log'),
  PUMPSTATION_UPDATE_LOCK_FILE:path.join(data,'update.lock'),NEXT_TELEMETRY_DISABLED:'1',BIND:'127.0.0.1'};
const run=(args,envIn=env)=>new Promise((resolve,reject)=>{const c=spawn(process.execPath,args,{cwd:app,env:envIn});let output='';c.stdout.on('data',x=>output+=x);c.stderr.on('data',x=>output+=x);c.on('error',reject);c.on('close',code=>resolve({code,output}));});
const listener=createServer();await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve)});
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const url=`http://127.0.0.1:${port}`;let server;
try {
  // A direct invocation cannot activate the legacy runner, even with its
  // expected variables and a fake override; no new files may appear.
  const before=await readdir(work);
  const result=await run(['scripts/update-runner.mjs'],{...env,PS_UPDATE_APP_DIR:app,PS_UPDATE_DATA_ROOT:data,PS_UPDATE_MANIFEST_JSON:'{"version":"9.9.9"}',PS_UPDATE_STOP_TOKEN:secret,PUMPSTATION_ALLOW_UNSAFE_UPDATE:'1'});
  assert.equal(result.code,1);assert.match(result.output,/Legacy updater disabled/);assert.deepEqual(await readdir(work),before);assert.deepEqual(await readdir(data),['status.json']);
  assert.equal(await readFile(path.join(data,'status.json'),'utf8'),statusText);assert.equal(await readFile(archive,'utf8'),'synthetic retained upload');
  const initialized=await run(['scripts/init-db.mjs']);assert.equal(initialized.code,0,initialized.output.slice(-3000));
  server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',String(port)],{cwd:app,env,stdio:['ignore','pipe','pipe']});
  let log='';server.stdout.on('data',x=>log+=x);server.stderr.on('data',x=>log+=x);
  const closed=new Promise(resolve=>{server.once('error',resolve);server.once('close',resolve)});
  let healthy=false;
  for(let i=0;i<120;i++){
    if(server.exitCode!==null)throw new Error(`server exited ${log.slice(-3000)}`);
    try{const r=await fetch(`${url}/api/health`,{signal:AbortSignal.timeout(500)});if(r.ok){healthy=true;break}}catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  assert(healthy,log.slice(-3000));
  const login=await fetch(`${url}/api/auth`,{method:'POST',headers:{'content-type':'application/json',origin:url},body:JSON.stringify({key:'admin',pin:'4444'})});
  assert.equal(login.status,200,await login.text());const cookie=login.headers.get('set-cookie').split(';')[0];
  const request=async(endpoint,options={})=>fetch(`${url}${endpoint}`,{...options,headers:{cookie,origin:url,...options.headers}});
  const status=await request('/api/admin/update');assert.equal(status.status,200);const json=await status.json();assert.equal(json.enabled,false);assert.equal(json.status.phase,'staged');
  const anonymous=await fetch(`${url}/api/admin/update`,{method:'POST',headers:{origin:url,'content-type':'application/json'},body:'{}'});assert([401,403].includes(anonymous.status));
  const other=await fetch(`${url}/api/auth`,{method:'POST',headers:{'content-type':'application/json',origin:url},body:JSON.stringify({key:'A',pin:'1111'})});
  assert.equal(other.status,200,await other.text());const otherCookie=other.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/api/admin/update',{method:'POST',headers:{cookie:otherCookie,'content-type':'application/json'},body:'{}'})).status,403);
  const sent=await request('/api/admin/update',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pin:'4444',confirm:true,stageId:'synthetic'})});assert.equal(sent.status,409);
  const form=new FormData();form.set('file',new File(['synthetic zip'],'test.zip',{type:'application/zip'}));
  assert.equal((await request('/api/admin/update',{method:'POST',body:form})).status,409);
  assert.equal((await request('/api/admin/update',{method:'DELETE'})).status,409);
  for(const method of ['POST','DELETE'])assert.equal((await request('/api/admin/update/stop',{method,headers:{'x-pumpstation-update-token':secret}})).status,409);
  await new Promise(resolve=>setTimeout(resolve,900));
  assert.equal((await fetch(`${url}/api/health`)).status,200,'server still alive after stop request');
  assert.equal(await readFile(launcher,'utf8'),'fixture launcher, do not change');
  for(const p of ['update.log','update.lock'])assert(!(await readdir(data)).includes(p),`${p} must not be created`);
  assert.equal(await readFile(path.join(data,'status.json'),'utf8'),statusText,'previous status remains intact');
  assert.equal(await readFile(archive,'utf8'),'synthetic retained upload','previous upload remains intact');
  assert.deepEqual(await readdir(agent),[`${stageId}.zip`]);
  server.kill('SIGTERM');await closed;server=undefined;
  console.log('PASS | legacy updater blocked: direct runner, authenticated ZIP/apply/delete and stop requests; synthetic server remains alive and files unchanged');
  console.log('NOT proof of Windows shutdown, exclusivity, crash recovery or a working updater.');
}finally{if(server){server.kill('SIGKILL');await new Promise(resolve=>server.once('close',resolve));}await rm(work,{recursive:true,force:true});}
