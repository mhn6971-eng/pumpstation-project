import assert from 'node:assert/strict';
import { readBoundedJson } from '../src/lib/sync-protocol.ts';

const valid = new Request('https://local.test/sync', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ events: [{ id: 'event-123', note: 'آزمایش' }] }),
});
const parsed = await readBoundedJson(valid, 256);
assert.equal(parsed.status, 'ok');
assert.deepEqual(parsed.value, { events: [{ id: 'event-123', note: 'آزمایش' }] });

const declaredLarge = new Request('https://local.test/sync', {
  method: 'POST', headers: { 'content-length': '1000' }, body: '{}',
});
assert.deepEqual(await readBoundedJson(declaredLarge, 100), { status: 'too_large' });

const stream = new ReadableStream({
  start(controller) { controller.enqueue(new TextEncoder().encode('{"data":"' + 'x'.repeat(80))); controller.enqueue(new TextEncoder().encode('"}')); controller.close(); },
});
const chunkedLarge = new Request('https://local.test/sync', { method: 'POST', body: stream, duplex: 'half' });
assert.deepEqual(await readBoundedJson(chunkedLarge, 64), { status: 'too_large' }, 'streaming body limit applies without content-length');

const malformed = new Request('https://local.test/sync', { method: 'POST', body: '{not json}' });
assert.deepEqual(await readBoundedJson(malformed, 64), { status: 'invalid' });
console.log('PASS | sync JSON parser enforces byte limits for declared and streamed bodies');
