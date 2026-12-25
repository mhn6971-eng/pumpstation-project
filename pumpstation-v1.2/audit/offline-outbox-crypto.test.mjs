import assert from 'node:assert/strict';
import { decryptOutboxEvent, encryptOutboxEvent, shouldQueueAction, shouldQueueCall } from '../src/lib/offline-outbox.ts';

const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const event = {
  id: 'event-123', action: 'process.set', shiftKey: 'A', createdAt: 1730000000000,
  payload: { tag: 'PIT-001', value: 4.2, note: 'نمونهٔ ساختگی' },
};
const iv = new Uint8Array(12).fill(7);
const envelope = await encryptOutboxEvent(event, key, iv);
assert.equal(shouldQueueAction('process.set'), true);
assert.equal(shouldQueueAction('audit.verify'), false);
assert.equal(shouldQueueCall('backup.files'), false);
assert.equal(shouldQueueAction('backup.delete'), false, 'backup file deletion must never be queued for delayed execution');
assert.equal(shouldQueueCall('admin.pin'), true);
assert.equal(envelope.id, event.id);
assert.equal(envelope.ciphertext instanceof ArrayBuffer, true);
assert.equal(new TextDecoder().decode(envelope.ciphertext).includes('PIT-001'), false, 'stored payload must not be plaintext');
assert.deepEqual(await decryptOutboxEvent(envelope, key), event);
const otherKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
await assert.rejects(decryptOutboxEvent(envelope, otherKey));
console.log('PASS | offline outbox uses authenticated encryption and rejects a wrong key');
