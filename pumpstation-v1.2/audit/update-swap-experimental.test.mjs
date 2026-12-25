// Filesystem fixtures only; not a production updater or Windows proof.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { swapAppForSyntheticFixture as swap } from '../scripts/update-swap-experimental.mjs';
const base = await mkdtemp(path.join(os.tmpdir(), 'pump-swap-test-'));
process.env.PUMPSTATION_SYNTHETIC_ONLY = 'yes';
async function fixture(name) {
  const root = path.join(base, name);
  for (const d of ['app', 'app.staged', 'data']) await mkdir(path.join(root, d), { recursive: true });
  await writeFile(path.join(root, 'app/version'), 'old');
  await writeFile(path.join(root, 'app.staged/version'), 'new');
  await writeFile(path.join(root, 'data/records'), 'synthetic critical data');
  return { installRoot: root, protectedDirs: [path.join(root, 'data')], assertSafe: async () => true };
}
try {
  const basic = await fixture('success');
  const result = await swap(basic);
  assert.equal(await readFile(path.join(result.active, 'version'), 'utf8'), 'new');
  assert.equal(await readFile(path.join(result.previous, 'version'), 'utf8'), 'old');
  assert.equal(await readFile(path.join(basic.protectedDirs[0], 'records'), 'utf8'), 'synthetic critical data');
  const records = (await readFile(result.journal, 'utf8')).trim().split('\n').map(x => JSON.parse(x).event);
  assert.deepEqual(records, ['prepare','rename_old_intent','rename_old_done','rename_new_intent','rename_new_done']);
  await assert.rejects(() => swap(basic), /ENOENT|marker exists/);
  const rejected = await fixture('preflight');
  await assert.rejects(() => swap({ ...rejected, protectedDirs: [path.join(rejected.installRoot, 'app')] }), /overlap/);
  await assert.rejects(() => swap({ ...rejected, assertSafe: async () => false }), /assertion refused/);
  assert.deepEqual((await readdir(rejected.installRoot)).sort(), ['app','app.staged','data']);
  const failure = await fixture('after-old');
  let count = 0;
  await assert.rejects(() => swap({ ...failure, assertSafe: async () => ++count < 3 }), /assertion refused/);
  assert.equal(await readFile(path.join(failure.installRoot, 'app.previous/version'), 'utf8'), 'old');
  assert.equal(await readFile(path.join(failure.installRoot, 'app.staged/version'), 'utf8'), 'new');
  assert.equal(await readFile(path.join(failure.protectedDirs[0], 'records'), 'utf8'), 'synthetic critical data');
  const names = await readdir(failure.installRoot);
  assert(names.includes('.experimental-swap.lock') && names.includes('.experimental-swap.journal'));
  assert(!names.includes('app'));
  await assert.rejects(() => swap(failure), /ENOENT|marker exists/);
  const occupied = await fixture('collision');
  await mkdir(path.join(occupied.installRoot, 'app.previous'));
  await assert.rejects(() => swap(occupied), /marker exists/);
  assert.equal(await readFile(path.join(occupied.installRoot, 'app/version'), 'utf8'), 'old');
  console.log('PASS | isolated swap fixture: retention, overlap, no overwrite, failed-assertion markers');
  console.log('NOT proof of Windows behavior, OS DB exclusivity, or operational updater safety.');
} finally { await rm(base, { recursive: true, force: true }); }
