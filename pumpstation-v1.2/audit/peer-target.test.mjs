import assert from 'node:assert/strict';
import { parsePrivateHttpsOrigin, parseConfiguredPeerAddress } from '../src/lib/peer-target.ts';

assert.equal(parseConfiguredPeerAddress('192.168.20.5')?.origin, 'https://192.168.20.5');
assert.equal(parseConfiguredPeerAddress('192.168.20.5:8443')?.port, '8443');
assert.equal(parseConfiguredPeerAddress('https://192.168.20.5:8443')?.port, '8443');
assert.equal(parsePrivateHttpsOrigin('https://192.168.20.5')?.origin, 'https://192.168.20.5');
assert.equal(parsePrivateHttpsOrigin('https://10.0.0.4:8443')?.port, '8443');
for (const target of [
  '', 'my-server.local', '192.168.20.5/path', '8.8.8.8', 'http://192.168.20.5', 'https://example.com', 'https://8.8.8.8',
  'https://127.0.0.1', 'https://192.168.20.5/path', 'https://192.168.20.5/?x=1',
  'https://user:pass@192.168.20.5', 'https://192.168.020.5', 'https://172.32.1.1',
]) assert.equal(parsePrivateHttpsOrigin(target), null, `must reject target ${target}`);
console.log('PASS | private peer targets (smart assistant / Ollama removed in 1.4.58)');
