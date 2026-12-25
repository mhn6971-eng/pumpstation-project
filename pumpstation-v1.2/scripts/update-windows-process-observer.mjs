// READ-ONLY Windows process observation, NOT a shutdown or DB lock.
// Even an empty/healthy result cannot authorize a snapshot, update, restore,
// termination, stale-lock cleanup or launch. Process lists and files can race,
// PIDs can be reused, and other uncooperative DB users may not be discovered.
// Keep command lines in memory only: they can contain credentials.
import { execFile } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const MAX_LOCK_BYTES = 16 * 1024;
const PID_MAX = 0x7fffffff;
function validPid(p) { return Number.isSafeInteger(p) && p >= 1 && p <= PID_MAX; }
function safeFilePath(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('absolute path required');
  return path.resolve(input);
}
async function readSmallFile(file) {
  let info;
  try { info = await lstat(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > MAX_LOCK_BYTES) throw new Error('ambiguous process marker');
  const buffer = await readFile(file);
  if (buffer.length < 1 || buffer.length > MAX_LOCK_BYTES) throw new Error('ambiguous process marker');
  return buffer.toString('utf8');
}

/** Evaluate a supplied process list. Only reports potential relationships;
 * all outcomes deliberately retain canUpdate=false. No signal is sent. */
export function summarizeProcesses({ processes, ownerLock, serverPid, appDir, launcherPath }) {
  if (!Array.isArray(processes) || typeof appDir !== 'string' || !appDir || typeof launcherPath !== 'string' || !launcherPath) throw new Error('invalid observation input');
  const seen = new Map();
  for (const p of processes) {
    if (!p || !validPid(p.pid) || !Number.isSafeInteger(p.parentPid) || p.parentPid < 0 || p.parentPid > PID_MAX || seen.has(p.pid) || typeof p.name !== 'string' || (p.commandLine !== null && typeof p.commandLine !== 'string') || (p.createdAt !== null && !Number.isSafeInteger(p.createdAt))) throw new Error('invalid process observation');
    seen.set(p.pid, p);
  }
  if (serverPid !== null && !validPid(serverPid)) throw new Error('invalid server PID marker');
  if (ownerLock !== null && (!ownerLock || !validPid(ownerLock.pid) || !Number.isSafeInteger(ownerLock.startedAt) || ownerLock.startedAt < 1)) throw new Error('invalid DB owner marker');
  const candidatePids = new Set();
  const app = appDir.toLowerCase(); const launcher = launcherPath.toLowerCase();
  for (const p of seen.values()) {
    const cmd = p.commandLine?.toLowerCase();
    if (cmd && (cmd.includes(app) || cmd.includes(launcher))) candidatePids.add(p.pid);
  }
  if (serverPid && seen.has(serverPid)) candidatePids.add(serverPid);
  if (ownerLock && seen.has(ownerLock.pid)) candidatePids.add(ownerLock.pid);
  // Report descendants of observed candidates, not an identity assertion.
  let added;
  do {
    added = false;
    for (const p of seen.values()) if (candidatePids.has(p.parentPid) && !candidatePids.has(p.pid)) { candidatePids.add(p.pid); added = true; }
  } while (added);
  const owner = ownerLock ? seen.get(ownerLock.pid) : null;
  let ownerStatus = 'no-marker-not-proof-of-stopped';
  if (ownerLock && !owner) ownerStatus = 'marker-pid-not-in-process-list';
  else if (ownerLock && owner && owner.createdAt === null) ownerStatus = 'marker-pid-present-identity-unknown';
  else if (ownerLock && owner && owner.createdAt > ownerLock.startedAt + 2000) ownerStatus = 'marker-pid-reused-or-clock-changed';
  else if (ownerLock && owner) ownerStatus = 'marker-pid-present-identity-unproven';
  return Object.freeze({ canUpdate: false, ownerStatus, matchingProcessCount: candidatePids.size,
    serverMarkerPresent: serverPid !== null, dbMarkerPresent: ownerLock !== null,
    warning: 'Observations are not a shutdown, exclusive DB lease, or proof that all owners are stopped.' });
}

/** Queries local Windows with PowerShell/CIM. Reads marker files; never deletes
 * them, signals processes, modifies files or outputs command lines. If the
 * query or process conversion fails the operation fails closed. */
export async function observeWindowsProcesses({ appDir, launcherPath, serverPidFile, databaseDir }) {
  if (process.platform !== 'win32') throw new Error('Windows-only observation');
  const app = safeFilePath(appDir), launcher = safeFilePath(launcherPath), pidFile = safeFilePath(serverPidFile), db = safeFilePath(databaseDir);
  const marker = await readSmallFile(path.join(db, '.pumpstation.lock'));
  let ownerLock = null;
  if (marker !== null) {
    try { const x = JSON.parse(marker); ownerLock = { pid: x.pid, startedAt: x.startedAt }; }
    catch { throw new Error('invalid DB owner marker'); }
  }
  const pidRaw = await readSmallFile(pidFile);
  let serverPid = null;
  if (pidRaw !== null) {
    if (!/^\d+$/.test(pidRaw.trim())) throw new Error('invalid server PID marker');
    serverPid = Number(pidRaw.trim());
  }
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.isAbsolute(systemRoot)) throw new Error('Windows system directory unavailable');
  const shell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // No external input is interpolated into this command. Creation time can be
  // missing on access-restricted processes; such cases remain unknown.
  const command = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false); $p=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -gt 0 } | ForEach-Object { $t=$null; try { if ($_.CreationDate) { $t=[DateTimeOffset]::new($_.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds() } } catch {} ; @{ pid=[int]$_.ProcessId; parentPid=[int]$_.ParentProcessId; name=[string]$_.Name; commandLine=$_.CommandLine; createdAt=$t } }); ConvertTo-Json -InputObject $p -Depth 3 -Compress";
  let stdout;
  try {
    ({ stdout } = await execFileAsync(shell, ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }));
  } catch {
    // Do not propagate exec errors: their stdout/stderr may contain process secrets.
    throw new Error('Windows process query failed; status unknown');
  }
  let list; try { list = JSON.parse(stdout); } catch { throw new Error('unable to parse process list'); }
  if (!Array.isArray(list)) throw new Error('invalid process list');
  return summarizeProcesses({ processes: list, ownerLock, serverPid, appDir: app, launcherPath: launcher });
}
