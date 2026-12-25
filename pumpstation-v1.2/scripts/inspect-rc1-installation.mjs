// READ-ONLY experimental inspection of a selected RC1 install; NOT an updater.
// This does not stop processes, prove PGlite exclusivity, authorize a change,
// validate Windows volume/ACL/junction races, verify backups, or apply updates.
// A successful result must NEVER be used alone to allow replacement or deletion.
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const KEYS = ['dataRoot', 'databaseDir', 'processReportDir', 'pmReportDir', 'backupDir', 'catalogDir', 'archiveDir', 'mirrorDir', 'pgdumpDir', 'logDir', 'stateDir', 'rosterFile', 'sessionSecretDir', 'mirrorTokenFile'];
function canonical(s) { return process.platform === 'win32' ? s.toLowerCase() : s; }
function equals(a, b) { return canonical(a) === canonical(b); }
function contains(parent, child) {
  const rel = path.relative(canonical(parent), canonical(child));
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}
function overlap(a, b) { return contains(a, b) || contains(b, a); }
function fullPath(input, label) {
  if (typeof input !== 'string' || !input || input.trim() !== input || !path.isAbsolute(input)) throw new Error(`invalid absolute path: ${label}`);
  if (process.platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(input)) throw new Error(`UNC or device path: ${label}`);
  if (input.split(/[\\/]/).some(part => part === '.' || part === '..')) throw new Error(`unsafe path: ${label}`);
  return path.resolve(input);
}
async function noLinks(location, allowMissing = false) {
  const components = [];
  for (let current = location;; current = path.dirname(current)) {
    components.push(current);
    if (current === path.dirname(current)) break;
  }
  let missing = false;
  for (const current of components.reverse()) {
    if (missing) continue;
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error('symbolic link or junction in path');
      if (current !== location && !info.isDirectory()) throw new Error('non-directory path component');
    } catch (e) {
      if (allowMissing && e?.code === 'ENOENT') { missing = true; continue; }
      throw e;
    }
  }
  return !missing;
}
async function file(location) {
  if (!await noLinks(location)) throw new Error('missing required file');
  if (!(await lstat(location)).isFile()) throw new Error('required file is not a file');
}
async function dir(location) {
  if (!await noLinks(location)) throw new Error('missing required directory');
  if (!(await lstat(location)).isDirectory()) throw new Error('required directory is not a directory');
}
async function json(location) {
  await file(location);
  const info = await lstat(location);
  if (info.size > 1024 * 1024) throw new Error('configuration file too large');
  return JSON.parse(await readFile(location, 'utf8'));
}

/** Inspect paths and version with read-only operations. Even if successful,
 * canUpdate is false: process ownership and safe activation are not verified. */
export async function inspectInstalledRc1(rootInput) {
  const root = fullPath(rootInput, 'installRoot');
  if (root === path.parse(root).root) throw new Error('installRoot cannot be a volume root');
  await dir(root);
  if (!equals(await realpath(root), root)) throw new Error('install root alias');
  const config = await json(path.join(root, 'config', 'install.json'));
  if (!config || typeof config !== 'object' || config.appVersion !== '1.4.35-rc.1') throw new Error('unsupported config version');
  if (!equals(fullPath(config.installRoot, 'installRoot'), root)) throw new Error('configuration root mismatch');
  const app = fullPath(config.appDir, 'appDir');
  const runtime = fullPath(config.runtimeDir, 'runtimeDir');
  if (!equals(app, path.join(root, 'app')) || !equals(runtime, path.join(root, 'runtime'))) throw new Error('unexpected app or runtime location');
  await dir(app); await dir(runtime);
  await file(path.join(runtime, 'node.exe'));
  await file(path.join(app, 'scripts', 'serve.mjs'));
  await file(path.join(app, '.next', 'BUILD_ID'));
  await file(path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next'));
  const packageInfo = await json(path.join(app, 'package.json'));
  if (packageInfo.name !== 'pumpstation-monitoring' || packageInfo.version !== config.appVersion) throw new Error('application version mismatch');
  const data = {};
  for (const key of KEYS) {
    const value = fullPath(config[key], key);
    // Mirror may be intentionally placed on separate media; all others in this
    // RC1 installation must be inside its selected installation root.
    if (key !== 'mirrorDir' && !contains(root, value)) throw new Error(`${key} outside install root`);
    await noLinks(value, true);
    data[key] = value;
  }
  for (const leaf of ['app', 'app.staged', 'app.previous']) {
    const proposed = path.join(root, leaf);
    if (overlap(proposed, runtime)) throw new Error('application overlaps runtime');
    for (const [key, value] of Object.entries(data)) if (overlap(proposed, value)) throw new Error(`application overlaps protected ${key}`);
  }
  await dir(data.databaseDir);
  await file(path.join(data.databaseDir, 'PG_VERSION'));
  await file(path.join(root, 'launch-pumpstation.ps1'));
  await file(path.join(root, 'launch-pumpstation.vbs'));
  await file(path.join(root, 'Pumpstation.lnk'));
  return Object.freeze({ appVersion: config.appVersion, structureChecked: true, canUpdate: false,
    blockers: Object.freeze(['process ownership and shutdown not verified', 'database exclusivity not verified', 'backup and restore not verified', 'Windows filesystem and interruption safety not verified']) });
}
