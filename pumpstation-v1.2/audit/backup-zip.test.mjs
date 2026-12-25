import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import yauzl from 'yauzl';
import { publishBackupZip } from '../src/lib/backup-zip.ts';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pump-backup-zip-test-'));
const stamp = '1405-08-13_12-34-56';
const token = (n) => n.toString(16).padStart(32, '0');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const source = Buffer.from(JSON.stringify({ synthetic: true, rows: [{ id: 1, value: 'ایزوله' }] }));
async function entriesOf(bytes) {
  const zip = await yauzl.fromBufferPromise(Buffer.from(bytes), { lazyEntries: false, decodeStrings: true });
  const items = {};
  for await (const entry of zip.eachEntry()) {
    const stream = await zip.openReadStreamPromise(entry);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    items[entry.fileName] = Buffer.concat(chunks);
  }
  return items;
}
try {
  const result = await publishBackupZip(root, stamp, source, fs, () => token(1));
  assert.equal(path.basename(result.file), `pumpstation-${stamp}-${token(1)}.zip`);
  const zipBytes = await fs.readFile(path.join(root, result.file));
  assert.equal(sha(zipBytes), (await fs.readFile(path.join(root, `${result.file}.sha256`), 'utf8')).trim());
  const entries = await entriesOf(zipBytes);
  assert.deepEqual(Object.keys(entries).sort(), ['backup.json', 'backup.json.sha256']);
  assert.deepEqual(entries['backup.json'], source);
  assert.equal(entries['backup.json.sha256'].toString('utf8').trim(), `${sha(source)}  backup.json`);
  await assert.rejects(publishBackupZip(root, stamp, Buffer.from('other data'), fs, () => token(1)), { code: 'EEXIST' });
  assert.deepEqual(await fs.readFile(path.join(root, result.file)), zipBytes);
  const failDir = path.join(root, 'fail'); await fs.mkdir(failDir);
  const unsupported = { ...fs, link: async () => { throw Object.assign(new Error('synthetic'), { code: 'ENOTSUP' }); } };
  await assert.rejects(publishBackupZip(failDir, stamp, source, unsupported, () => token(2)), { code: 'ENOTSUP' });
  assert.deepEqual(await fs.readdir(failDir), []);
  console.log('PASS | isolated ZIP contents, embedded SHA-256, sidecar checksum, no-overwrite and publication-failure cleanup');
} finally { await fs.rm(root, { recursive: true, force: true }); }
