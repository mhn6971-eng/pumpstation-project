// Pure lexical fixture tests only; not Windows filesystem or updater tests.
import assert from 'node:assert/strict';
import { planInstalledRc1Update } from '../scripts/update-rc1-single-layout.mjs';
const root = 'D:\\ایستگاه\\Pumpstation-1234';
const config = {
  appVersion: '1.4.35-rc.1', installRoot: root, appDir: `${root}\\app`, runtimeDir: `${root}\\runtime`,
  dataRoot: `${root}\\data`, databaseDir: `${root}\\data\\Database`, processReportDir: `${root}\\data\\Process-Reports`,
  pmReportDir: `${root}\\data\\PM-Reports`, backupDir: `${root}\\data\\Backups`, catalogDir: `${root}\\data\\Backups\\Attachments-Catalog`,
  archiveDir: `${root}\\data\\Backups\\Cold-Archive`, mirrorDir: 'E:\\external-mirror', pgdumpDir: `${root}\\data\\Backups\\Postgres-Dumps`,
  logDir: `${root}\\data\\Logs`, stateDir: `${root}\\config`, rosterFile: `${root}\\config\\roster.local.json`,
  sessionSecretDir: `${root}\\config\\session-secret`, mirrorTokenFile: `${root}\\config\\mirror-token`,
};
const plan = planInstalledRc1Update(config);
assert.equal(plan.root, root);
assert.equal(plan.app, `${root}\\app`);
assert.equal(plan.existingShortcut, `${root}\\Pumpstation.lnk`);
assert.equal(plan.protectedPaths.mirrorDir, 'E:\\external-mirror');
assert.equal(plan.stage, `${root}\\app.update-candidate`);
assert(Object.isFrozen(plan) && Object.isFrozen(plan.protectedPaths));
assert.throws(() => planInstalledRc1Update({ ...config, appVersion: '1.4.36-rc.1' }), /unsupported/);
assert.throws(() => planInstalledRc1Update({ ...config, appDir: `${root}\\other` }), /unexpected/);
assert.throws(() => planInstalledRc1Update({ ...config, runtimeDir: `${root}\\app\\runtime` }), /unexpected/);
assert.throws(() => planInstalledRc1Update({ ...config, backupDir: `${root}\\APP\\Backups` }), /protected/);
assert.throws(() => planInstalledRc1Update({ ...config, databaseDir: `${root}\\app.update-candidate\\data` }), /protected/);
assert.throws(() => planInstalledRc1Update({ ...config, mirrorDir: `${root}\\APP.UPDATE-PREVIOUS` }), /protected/);
assert.throws(() => planInstalledRc1Update({ ...config, stateDir: root }), /protected/);
assert.throws(() => planInstalledRc1Update({ ...config, rosterFile: '' }), /path/);
assert.throws(() => planInstalledRc1Update({ ...config, dataRoot: '\\\\server\\share' }), /absolute/);
console.log('PASS | experimental RC1 same-install lexical plan; protected paths, existing shortcut and overlap checks');
console.log('NOT an updater: no Windows filesystem, process, DB or crash safety verified.');
