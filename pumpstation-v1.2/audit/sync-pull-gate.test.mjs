import assert from 'node:assert/strict';
import { withSyncActionGate, withSyncPullGate } from '../src/lib/sync-pull-gate.ts';

let activeActions = 0;
let pullActive = false;
const order = [];
const action = (label, ms = 15) => withSyncActionGate(async () => {
  assert.equal(pullActive, false, 'actions never overlap an exclusive pull');
  activeActions += 1; order.push(`${label}:start`);
  await new Promise((resolve) => setTimeout(resolve, ms));
  activeActions -= 1; order.push(`${label}:end`);
});
const pull = () => withSyncPullGate(async () => {
  assert.equal(activeActions, 0, 'pull waits until all earlier actions finish');
  assert.equal(pullActive, false, 'only one pull can run');
  pullActive = true; order.push('pull:start');
  await new Promise((resolve) => setTimeout(resolve, 10));
  pullActive = false; order.push('pull:end');
});

await Promise.all([action('a', 25), action('b', 25)]);
assert.equal(activeActions, 0);
await Promise.all([action('before-pull', 20), pull(), action('after-pull', 5)]);
assert.ok(order.indexOf('before-pull:end') < order.indexOf('pull:start'));
assert.ok(order.indexOf('pull:end') < order.indexOf('after-pull:start'));
await assert.rejects(withSyncPullGate(async () => { throw new Error('synthetic'); }));
await action('after-failure', 1);
assert.equal(pullActive, false, 'failed pull releases the exclusive gate');
console.log('PASS | exclusive full pulls wait for active writes, preserve FIFO fairness, and release after errors');
