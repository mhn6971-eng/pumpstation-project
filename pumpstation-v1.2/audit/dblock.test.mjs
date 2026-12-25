import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireDbLock, releaseDbLock, lockPath } from '../src/lib/dblock.ts';

if (process.argv[2] === '--child') {
  const dir = process.argv[3];
  process.send({ type: 'ready' });
  process.on('message', (message) => {
    if (message === 'go') {
      try { acquireDbLock(dir); process.send({ type: 'result', acquired: true }); }
      catch { process.send({ type: 'result', acquired: false }); }
    } else if (message === 'finish') {
      try { releaseDbLock(dir); } finally { process.exit(0); }
    }
  });
} else {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'pumpstation-db-lock-test-'));
  try {
    const file = lockPath(temp);
    assert.equal(acquireDbLock(temp), true);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.pid, process.pid);
    assert.ok(saved.token);
    // A changed owner/token must never be unlinked by this process.
    writeFileSync(file, JSON.stringify({ ...saved, token: 'different' }));
    assert.throws(() => releaseDbLock(temp), /مالکیت/);
    assert.ok(existsSync(file));
    writeFileSync(file, JSON.stringify(saved));
    releaseDbLock(temp);
    assert.equal(existsSync(file), false);
    // Incomplete lock and abandoned guard are ambiguous and fail closed.
    writeFileSync(file, '{');
    assert.throws(() => acquireDbLock(temp), /ناقص/);
    assert.equal(readFileSync(file, 'utf8'), '{');
    rmSync(file);
    writeFileSync(`${file}.guard`, '{}');
    assert.throws(() => acquireDbLock(temp), /هماهنگی/);
    rmSync(`${file}.guard`);
    // A clearly nonexistent PID can be recovered under the shared guard.
    writeFileSync(file, JSON.stringify({ pid: 2147483647, startedAt: 0, dir: temp }));
    assert.equal(acquireDbLock(temp), true);
    releaseDbLock(temp);

    const children = Array.from({ length: 8 }, () => fork(fileURLToPath(import.meta.url), ['--child', temp], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }));
    const waitFor = (child, type) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`child ${type} timed out`)), 15000);
      const onMessage = (msg) => { if (msg?.type === type) { clearTimeout(timeout); child.off('message', onMessage); resolve(msg); } };
      child.on('message', onMessage);
      child.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`child exited early: ${code}`)); });
    });
    await Promise.all(children.map((child) => waitFor(child, 'ready')));
    const results = children.map((child) => waitFor(child, 'result'));
    children.forEach((child) => child.send('go'));
    const acquired = (await Promise.all(results)).filter((item) => item.acquired);
    assert.equal(acquired.length, 1, `exactly one process should acquire, got ${acquired.length}`);
    const exited = children.map((child) => new Promise((resolve) => child.once('exit', resolve)));
    children.forEach((child) => child.send('finish'));
    await Promise.all(exited);
    assert.equal(existsSync(file), false);
    console.log('PASS | cooperative DB lock: eight concurrent owners, stale/invalid locks and token-protected release');
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
