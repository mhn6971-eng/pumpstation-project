import assert from 'node:assert/strict';
import { remoteBrowserStatus } from '../src/lib/remote-browser-status.ts';
assert.deepEqual(remoteBrowserStatus(undefined,100000),{status:'unknown',ageSeconds:null});
assert.deepEqual(remoteBrowserStatus(100000,100000),{status:'recent',ageSeconds:0});
assert.deepEqual(remoteBrowserStatus(100000,175000),{status:'recent',ageSeconds:75});
assert.deepEqual(remoteBrowserStatus(100000,175001),{status:'stale',ageSeconds:75});
assert.deepEqual(remoteBrowserStatus(100000,99999),{status:'unknown',ageSeconds:null});
assert.deepEqual(remoteBrowserStatus(NaN,100000),{status:'unknown',ageSeconds:null});
console.log('PASS | browser heartbeat unknown/recent/stale boundary and backward clock');
