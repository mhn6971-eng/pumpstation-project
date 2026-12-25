// DESTRUCTIVE TEST FOR AN ISOLATED SYNTHETIC SERVER ONLY. Never point this at
// a real station: it writes readings, starts a motor and archives old rows.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.PUMPSTATION_SYNTHETIC_FIXTURE !== 'yes') throw new Error('Refusing to run without PUMPSTATION_SYNTHETIC_FIXTURE=yes');
const base = process.env.BASE ?? 'http://127.0.0.1:3187';
const post = async (url, body, cookie = '') => {
  const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return res;
};
async function login(key, pin) {
  const res = await post('/api/auth', { key, pin });
  assert.equal(res.status, 200, await res.text());
  return res.headers.get('set-cookie').split(';')[0];
}
async function action(cookie, action, payload = {}) {
  const res = await post('/api/actions', { action, payload }, cookie);
  const value = await res.json();
  return { res, value };
}
const admin = await login('admin', '9009');
const operator = await login('A', '1011');
if (process.argv[2] === 'first') {
  const day = '1400/01/01';
  for (const [name, payload] of [
    ['process.set', { tag: 'PIT-001', value: 4.2, day, intervalIndex: 0 }],
    ['motor.values', { tag: 'M-01', values: { T1: 44 }, day, intervalIndex: 0 }],
    ['motor.state', { tag: 'M-01', state: 'on' }],
  ]) {
    const result = await action(admin, name, payload);
    assert.equal(result.res.status, 200, `${name}: ${JSON.stringify(result.value)}`);
  }
  const archive = await action(admin, 'data.archive', { years: 1 });
  assert.equal(archive.res.status, 200, JSON.stringify(archive.value));
  assert.ok(archive.value.processRows >= 1 && archive.value.motorRows >= 1);
  for (const [name, payload] of [
    ['process.set', { tag: 'PIT-001', value: 5.2, day, intervalIndex: 0 }],
    ['motor.values', { tag: 'M-01', values: { T1: 45 }, day, intervalIndex: 0 }],
  ]) {
    const rejected = await action(admin, name, payload);
    assert.equal(rejected.res.status, 400, `archived correction should fail closed: ${JSON.stringify(rejected.value)}`);
  }
  for (const query of ['scope=process&tag=PIT-001', 'scope=motor&tag=M-01&param=T1']) {
    const res = await fetch(`${base}/api/history?${query}&from=1400/01/01&to=1400/01/01`, { headers: { cookie: admin } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.points.length, 1);
    assert.equal(body.points[0].y, query.startsWith('scope=process') ? 4.2 : 44);
  }
  const res = await post('/api/report-archives', { kind: 'process', day }, admin);
  assert.equal(res.status, 200, `report ZIP failed: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pumpstation-report-fixture-'));
  try {
    const zip = path.join(dir, 'report.zip');
    writeFileSync(zip, bytes);
    const read = (name) => JSON.parse(execFileSync('unzip', ['-p', zip, name], { encoding: 'utf8' }));
    assert.equal(read('processReadings.json')[0].value, 4.2);
    assert.equal(read('motorReadings.json')[0].value, 44);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  console.log('PASS | synthetic old readings survive archiving and are returned by trends and report ZIP');
} else if (process.argv[2] === 'collision') {
  // The isolated database has been prepared with two different rows sharing
  // the same id across live and archive tables. Archive must fail closed.
  const result = await action(admin, 'data.archive', { years: 1 });
  assert.ok(!result.res.ok, `conflicting archive must fail, got ${JSON.stringify(result.value)}`);
  const response = await fetch(`${base}/api/history?scope=process&tag=PIT-002&from=1400/01/02&to=1400/01/02`, { headers: { cookie: admin } });
  const history = await response.json();
  assert.deepEqual(history.points.map((p) => p.y).sort((a, b) => a - b), [3.1, 4.1]);
  console.log('PASS | synthetic archive id collision fails without deleting either reading');
} else if (process.argv[2] === 'restart') {
  const res = await fetch(`${base}/api/state`, { headers: { cookie: admin } });
  const state = await res.json();
  const motor = state.motors.find((item) => item.tag === 'M-01');
  assert.equal(motor.state, 'on');
  assert.ok(motor.totalHours >= 25 && motor.totalHours < 26, `expected ~25 hours after simulated outage: ${motor.totalHours}`);
  const rejected = await action(operator, 'motor.hours', { tag: 'M-01', hours: 1 });
  assert.equal(rejected.res.status, 403, JSON.stringify(rejected.value));
  const off = await action(admin, 'motor.state', { tag: 'M-01', state: 'off' });
  assert.equal(off.res.status, 200, JSON.stringify(off.value));
  const again = await (await fetch(`${base}/api/state`, { headers: { cookie: admin } })).json();
  const stopped = again.motors.find((item) => item.tag === 'M-01');
  assert.equal(stopped.state, 'off');
  assert.ok(stopped.totalHours >= 25 && stopped.totalHours < 26);
  console.log('PASS | synthetic persisted ON timestamp accrues ~25h across restart; lower counter rejected; OFF retains elapsed time');
} else {
  throw new Error('Specify first or restart');
}
