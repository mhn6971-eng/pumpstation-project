// EXPERIMENTAL, PURE PATH PLANNING ONLY. This is NOT an updater.
// Input is untrusted installed RC1 config; output names are only proposals.
// Windows reparse points, actual volume identity, process/DB ownership, shortcuts,
// access permissions, concurrency and power-loss recovery are NOT checked here.
// NEVER use this plan by itself to replace or delete files or launch software.
import path from 'node:path';
import { planWindowsLayout } from './update-layout.mjs';
const p = path.win32;
const requiredProtected = ['dataRoot', 'databaseDir', 'processReportDir', 'pmReportDir', 'backupDir', 'catalogDir', 'archiveDir', 'mirrorDir', 'pgdumpDir', 'logDir', 'stateDir', 'rosterFile', 'sessionSecretDir', 'mirrorTokenFile'];
function normalize(value) { return planWindowsLayout(value).root; }
function isWithin(parent, child) {
  const rel = p.relative(parent.toLowerCase(), child.toLowerCase());
  return !rel || (rel !== '..' && !rel.startsWith('..\\') && !p.isAbsolute(rel));
}
function overlaps(a, b) { return isWithin(a, b) || isWithin(b, a); }

/** Compute a non-authorizing plan for an existing 1.4.35 RC1 installation.
 * Keeps config paths, data paths and the existing shortcut unchanged. */
export function planInstalledRc1Update(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.appVersion !== '1.4.35-rc.1') throw new Error('unsupported installation or version');
  const root = normalize(config.installRoot);
  const app = normalize(config.appDir);
  const runtime = normalize(config.runtimeDir);
  if (app.toLowerCase() !== p.join(root, 'app').toLowerCase() || runtime.toLowerCase() !== p.join(root, 'runtime').toLowerCase()) throw new Error('unexpected RC1 app or runtime path');
  const protectedPaths = Object.fromEntries(requiredProtected.map(k => [k, normalize(config[k])]));
  const candidates = { app, stage: p.join(root, 'app.update-candidate'), previous: p.join(root, 'app.update-previous') };
  for (const [name, proposed] of Object.entries(candidates)) {
    if (overlaps(proposed, runtime)) throw new Error(`${name} overlaps runtime`);
    for (const [key, value] of Object.entries(protectedPaths)) {
      if (overlaps(proposed, value)) throw new Error(`${name} overlaps protected ${key}`);
    }
  }
  // No side effects, no shortcut manipulation, no deletion or data migration.
  return Object.freeze({ root, ...candidates, runtime, launcher: p.join(root, 'launch-pumpstation.vbs'), existingShortcut: p.join(root, 'Pumpstation.lnk'), protectedPaths: Object.freeze(protectedPaths) });
}
