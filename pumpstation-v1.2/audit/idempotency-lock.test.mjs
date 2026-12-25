import assert from 'node:assert/strict';
import { withIdempotencyLock } from '../src/lib/idempotency-lock.ts';

const responses = new Map();
let executions = 0;
const request = () => withIdempotencyLock('shift-A:sync/event-1', async () => {
  const prior = responses.get('shift-A:sync/event-1');
  if (prior) return prior;
  executions += 1;
  await new Promise((resolve) => setTimeout(resolve, 15));
  const result = { ok: true, serial: executions };
  responses.set('shift-A:sync/event-1', result);
  return result;
});
const replayed = await Promise.all(Array.from({ length: 12 }, request));
assert.equal(executions, 1, 'concurrent duplicate idempotency keys execute once');
assert.ok(replayed.every((item) => item.serial === 1));

let active = 0;
let maxActive = 0;
await Promise.all(['left', 'right'].map((key) => withIdempotencyLock(key, async () => {
  active += 1;
  maxActive = Math.max(maxActive, active);
  await new Promise((resolve) => setTimeout(resolve, 10));
  active -= 1;
})));
assert.equal(maxActive, 2, 'different keys are not unnecessarily serialized');

await assert.rejects(withIdempotencyLock('retry-after-error', async () => { throw new Error('synthetic'); }));
assert.equal(await withIdempotencyLock('retry-after-error', async () => 'recovered'), 'recovered', 'a failed handler releases its lock');
console.log('PASS | same-key requests serialize, distinct keys run concurrently, and failures release the lock');
