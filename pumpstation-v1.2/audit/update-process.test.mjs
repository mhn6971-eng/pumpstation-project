import assert from "node:assert/strict";
import { startTrackedProcess } from "../scripts/update-process.mjs";

// Disposable Node child, no app, production data, server port, or DB.
const program = `process.on('message', m => { if (m === 'stop') process.exit(0); }); setInterval(() => {}, 1000);`;
const spawnFixture = () => startTrackedProcess({
  command: process.execPath, args: ["-e", program],
  stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ...process.env },
});
const stop = ({ child }) => { child.send("stop"); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const child1 = await spawnFixture();
try {
  const result = await child1.requestGracefulStop(stop, 5000);
  assert.deepEqual(result, { status: "exited", code: 0, signal: null });
  assert.deepEqual(await child1.waitForExit(100), result);
} finally {
  if (child1.child.exitCode === null) { child1.child.send("stop"); await child1.waitForExit(5000); }
}

const child2 = await spawnFixture();
try {
  const result = await child2.requestGracefulStop(async () => {}, 100);
  assert.deepEqual(result, { status: "timeout" });
  assert.equal(child2.child.exitCode, null, "timeout must not kill the child");
  await assert.rejects(() => child2.requestGracefulStop(stop, 100), /already attempted/);
  child2.child.send("stop");
  assert.equal((await child2.waitForExit(5000)).status, "exited");
} finally {
  if (child2.child.exitCode === null) { child2.child.send("stop"); await child2.waitForExit(5000); }
}

const child3 = await spawnFixture();
try {
  let wasAborted = false;
  const result = await child3.requestGracefulStop(({ signal }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => { wasAborted = true; resolve(); }, { once: true });
  }), 100);
  assert.equal(result.status, "request_timeout");
  assert.equal(wasAborted, true);
  assert.equal(child3.child.exitCode, null);
  child3.child.send("stop");
  assert.equal((await child3.waitForExit(5000)).status, "exited");
} finally {
  if (child3.child.exitCode === null) { child3.child.send("stop"); await child3.waitForExit(5000); }
}

const child4 = await spawnFixture();
try {
  const request = child4.requestGracefulStop(async () => { await sleep(150); }, 1000);
  await assert.rejects(() => child4.requestGracefulStop(stop, 1000), /already attempted/);
  child4.child.send("stop");
  assert.equal((await request).status, "exited");
} finally {
  if (child4.child.exitCode === null) { child4.child.send("stop"); await child4.waitForExit(5000); }
}
await assert.rejects(() => startTrackedProcess({ command: process.platform === "win32" ? "Z:\\not-a-real-app\\missing.exe" : "/not-a-real-app/missing" }), /ENOENT/);
console.log("PASS | experimental direct-child monitor: graceful request, timeout without kill, abort, duplicate and spawn failure");
