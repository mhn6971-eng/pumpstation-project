// Pure synthetic observations. These tests do not query Windows or prove shutdown.
import assert from 'node:assert/strict';
import { summarizeProcesses as summarize, observeWindowsProcesses } from '../scripts/update-windows-process-observer.mjs';
const base = { appDir: 'C:\\Station\\app', launcherPath: 'C:\\Station\\launch-pumpstation.ps1', ownerLock: null, serverPid: null, processes: [] };
const proc = (pid,parentPid,name,commandLine,createdAt) => ({pid,parentPid,name,commandLine,createdAt});
let r = summarize(base);
assert.equal(r.ownerStatus,'no-marker-not-proof-of-stopped'); assert.equal(r.canUpdate,false); assert.equal(r.matchingProcessCount,0);
r = summarize({...base, serverPid: 100, ownerLock: {pid: 101,startedAt: 20000}, processes: [
  proc(100,10,'node.exe','node C:\\Station\\app\\scripts\\serve.mjs start',10000),
  proc(101,100,'node.exe','node node_modules/next/dist/bin/next start',10001),
  proc(102,101,'node.exe',null,10002),
  proc(103,10,'node.exe','unrelated synthetic secret abc',10003),
]});
assert.equal(r.matchingProcessCount,3); assert.equal(r.ownerStatus,'marker-pid-present-identity-unproven'); assert.equal(r.canUpdate,false);
assert(!JSON.stringify(r).includes('secret'), 'never expose process command lines');
r = summarize({...base, ownerLock:{pid:101,startedAt:20000}, processes:[proc(101,10,'node.exe',null,50000)]});
assert.equal(r.ownerStatus,'marker-pid-reused-or-clock-changed'); assert.equal(r.canUpdate,false);
r = summarize({...base, ownerLock:{pid:101,startedAt:20000}, processes:[proc(101,10,'node.exe',null,null)]});
assert.equal(r.ownerStatus,'marker-pid-present-identity-unknown');
r = summarize({...base, ownerLock:{pid:101,startedAt:20000}});
assert.equal(r.ownerStatus,'marker-pid-not-in-process-list'); assert.equal(r.canUpdate,false);
assert.throws(()=>summarize({...base,ownerLock:{pid:101,startedAt:'x'}}),/invalid DB owner/);
assert.throws(()=>summarize({...base,serverPid:0}),/invalid server PID/);
assert.throws(()=>summarize({...base,processes:[proc(1,0,'node.exe',null,1),proc(1,0,'node.exe',null,1)]}),/invalid process/);
assert.throws(()=>summarize({...base,processes:[proc(1,0,'node.exe',undefined,1)]}),/invalid process/);
if (process.platform !== 'win32') await assert.rejects(()=>observeWindowsProcesses({}),/Windows-only/);
console.log('PASS | synthetic process observations: descendants, PID reuse, incomplete identity, no secret output and fail-closed');
console.log('NOT proof of Windows CIM behavior, shutdown or exclusive database ownership.');
