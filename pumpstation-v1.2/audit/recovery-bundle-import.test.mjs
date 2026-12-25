// Fixtures only: this component is not an updater and these tests do not prove Windows safety.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importRecoveryBundle } from '../scripts/recovery-bundle-import.mjs';
const root = await mkdtemp(path.join(os.tmpdir(), 'pump-recovery-fixture-'));
const source = path.join(root, 'pumpstation-bundle-synthetic');
const dest = path.join(root, 'destination');
const content = Buffer.from('fake compressed bytes, not a real DB');
const digest = createHash('sha256').update(content).digest('hex');
const manifest = { format: 'pumpstation-recovery-bundle', formatVersion: 1, name: path.basename(source), complete: true, missingCatalogFiles: [], missingColdFiles: [], tables: [{ table: 'settings', file: 'tables/settings.jsonl.gz', bytes: content.length, fileSha256: digest }], assets: [] };
try {
  await mkdir(path.join(source, 'tables'), { recursive: true }); await mkdir(dest);
  const file = path.join(source, 'tables/settings.jsonl.gz');
  await writeFile(file, content); await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest));
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: source }), /overlap/);
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: path.join(source, 'tables') }), /overlap/);
  const corrupt = { ...manifest, missingColdFiles: ['old.jsonl.gz'] };
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify(corrupt));
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: dest }), /incomplete/);
  const traversal = { ...manifest, tables: [{ ...manifest.tables[0], file: '../settings.jsonl.gz' }] };
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify(traversal));
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: dest }), /invalid table path/);
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(file, 'corrupt');
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: dest }), /file mismatch/);
  assert.deepEqual(await readdir(dest), []);
  await writeFile(file, content);
  const result = await importRecoveryBundle({ sourceDir: source, targetBundlesDir: dest });
  assert.deepEqual(await readFile(path.join(result.destination, 'tables/settings.jsonl.gz')), content);
  assert.deepEqual(JSON.parse(await readFile(path.join(result.destination, 'manifest.json'))), manifest);
  await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: dest }), { code: 'EEXIST' });
  await rm(file); let linked = false;
  try { await symlink(path.join(result.destination, 'tables/settings.jsonl.gz'), file, 'file'); linked = true; }
  catch (e) { if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(e.code)) throw e; }
  if (linked) {
    const another = path.join(root, 'another'); await mkdir(another);
    await assert.rejects(() => importRecoveryBundle({ sourceDir: source, targetBundlesDir: another }), /file mismatch/);
  }
  console.log('PASS | experimental bundle copy: overlap, missing assets, traversal, corruption, no overwrite and links');
  console.log('This copy helper does not verify complete database semantics or perform a restore.');
} finally { await rm(root, { recursive: true, force: true }); }
