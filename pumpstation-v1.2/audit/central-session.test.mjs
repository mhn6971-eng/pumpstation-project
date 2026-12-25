import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temp = mkdtempSync(path.join(os.tmpdir(), 'pumpstation-central-session-'));
const secretDir = path.join(temp, 'secret');
const sessionDir = path.join(temp, 'sessions');
process.env.SESSION_SECRET_DIR = secretDir;
process.env.CENTRAL_SESSION_DIR = sessionDir;

try {
  const moduleUrl = new URL('../src/lib/central-session.ts', import.meta.url).href;
  const { centralSessionFor, clearCentralSession, setCentralSession } = await import(moduleUrl);
  const shiftKey = 'shift-A';
  const value = { cookie: 'ps_session=v2.0123456789abcdef.payload.signature', expiresAt: Date.now() + 60_000 };
  assert.equal(setCentralSession(shiftKey, value), true, 'persistent secret allows encrypted session storage');
  assert.deepEqual(centralSessionFor(shiftKey), value);

  const files = readdirSync(sessionDir);
  assert.equal(files.length, 1);
  const encrypted = readFileSync(path.join(sessionDir, files[0]), 'utf8');
  assert.equal(encrypted.includes(value.cookie), false, 'upstream cookie is never stored as plaintext');

  const childCode = `const { centralSessionFor } = await import(${JSON.stringify(moduleUrl)}); console.log(JSON.stringify(centralSessionFor(${JSON.stringify(shiftKey)})));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], {
    encoding: 'utf8',
    env: { ...process.env, SESSION_SECRET: '', SESSION_SECRET_DIR: secretDir, CENTRAL_SESSION_DIR: sessionDir },
  });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout.trim()), value, 'encrypted session survives a process restart');

  const wrongSecret = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], {
    encoding: 'utf8',
    env: { ...process.env, SESSION_SECRET: 'wrong-secret-that-is-long-enough', SESSION_SECRET_DIR: secretDir, CENTRAL_SESSION_DIR: sessionDir },
  });
  assert.equal(wrongSecret.status, 0, wrongSecret.stderr);
  assert.equal(JSON.parse(wrongSecret.stdout.trim()), null, 'rotated secret fails closed');

  clearCentralSession(shiftKey);
  assert.equal(centralSessionFor(shiftKey), null);
  assert.equal(readdirSync(sessionDir).length, 0, 'logout/expiry cleanup removes persisted session');
  console.log('PASS | central upstream session is encrypted at rest, survives restart, rejects secret rotation, and clears cleanly');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
