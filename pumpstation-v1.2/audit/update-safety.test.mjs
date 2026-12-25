import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("../scripts/update-runner.mjs", import.meta.url), "utf8");
assert.match(script, /"ci", "--include=dev", "--offline", "--no-audit", "--no-fund"/, "in-app updater must try fully-offline npm ci first (station PCs have no internet)");
assert.match(script, /"ci", "--include=dev", "--prefer-offline", "--no-audit", "--no-fund"/, "in-app updater keeps a prefer-offline network fallback");
assert.match(script, /await rm\(lockFile, \{ force: true \}\);[\s\S]*?setStatus\("complete"[\s\S]*?\.catch\(\(error\) => log\(`WARN update succeeded/,
  "status errors after enabling writes must not trigger rollback");
assert.match(script, /await rm\(stageRoot, \{ recursive: true, force: true \}\)\.catch/,
  "cleanup errors after enabling writes must not trigger rollback");
const launcherBytes = readFileSync(new URL("../launch-pumpstation.ps1", import.meta.url));
assert.deepEqual(launcherBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
const launcher = launcherBytes.toString("utf8");
assert.match(launcher, /if \(-not \$updateLaunch\) \{ Remove-Item Env:\\PUMPSTATION_UPDATE_STOP_TOKEN/);
assert.match(launcher, /Write-LauncherDiagnostic "ERROR: \$message"/);
assert.match(launcher, /if \(\$updateLaunch\) \{ Write-LauncherDiagnostic "Prompt skipped/);

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const catchStart = script.indexOf("try {\n  await main();\n} catch (error) {\n");
assert.notEqual(catchStart, -1);
const catchBody = script.slice(catchStart).replace(/^try \{\n  await main\(\);\n\} catch \(error\) \{\n/, "").replace(/\n}\s*$/, "");
const args = ["error", "log", "appSwapped", "stopServer", "migrationStarted", "databaseBackedUp", "appLocalData", "restoreDatabase", "restorePreviousApp", "existsSync", "path", "appDir", "dataRelativeToApp", "switchDataRoot", "originalDataPaths", "rm", "lockFile", "serverStopped", "launch", "readFile", "waitForHealth", "clearStopToken", "setStatus", "logFile", "stageRoot", "process"];
const runCatch = new AsyncFunction(...args, catchBody);

async function simulate({ stopFails = false, dbFails = false } = {}) {
  const calls = [];
  const proc = { exitCode: 0 };
  const mark = (name) => async (...a) => { calls.push([name, ...a]); };
  const stop = async () => { calls.push(["stop"]); if (stopFails) throw new Error("cannot confirm candidate stopped"); };
  const restoreDb = async () => { calls.push(["restoreDatabase"]); if (dbFails) throw new Error("restore failed"); };
  await runCatch(new Error("health failure"), mark("log"), true, stop, true, true, false, restoreDb,
    mark("restorePreviousApp"), () => false, { join: (...x) => x.join("/") }, "/app", ".data", mark("switch"), { dataRoot: "/data" },
    mark("rm"), "/data/update.lock", true, mark("launch"), async () => '{"version":"1.4.33"}', async () => true,
    mark("clearStopToken"), mark("setStatus"), "/log", "/stage", proc);
  return calls;
}
const unsafe = await simulate({ stopFails: true });
for (const operation of ["restoreDatabase", "restorePreviousApp", "rm", "launch"]) assert.ok(!unsafe.some(([n]) => n === operation), `must not ${operation} if stop cannot be confirmed`);
assert.match(unsafe.find(([n]) => n === "setStatus")[2], /توقف امن یا بازگشت تأیید نشد/);
const failedDb = await simulate({ dbFails: true });
for (const operation of ["restorePreviousApp", "rm", "launch"]) assert.ok(!failedDb.some(([n]) => n === operation), `must not ${operation} after DB rollback failure`);
const safe = await simulate();
for (const operation of ["stop", "restoreDatabase", "restorePreviousApp", "rm", "launch", "clearStopToken"]) assert.ok(safe.some(([n]) => n === operation), `expected ${operation} after confirmed stop`);

const start = script.indexOf("async function stopServer() {");
const end = script.indexOf("\nasync function clearStopToken()", start);
assert.ok(start >= 0 && end > start);
const body = script.slice(start, end).replace(/^async function stopServer\(\) \{\n/, "").replace(/\n}\s*$/, "");
const stop = new AsyncFunction("readFile", "path", "dbDir", "process", "fetch", "baseUrl", "token", "AbortSignal", "Date", "setTimeout", `let serverStopped = false;\n${body}\nreturn serverStopped;`);
let kills = 0;
const gone = () => Object.assign(new Error("gone"), { code: "ESRCH" });
const proc = { pid: 999, kill() { if (++kills > 1) throw gone(); } };
const fakeFetch = async (url) => ({ ok: url.endsWith("/stop") });
assert.equal(await stop(async () => '{"pid":123}', {join: (...x) => x.join("/")}, "/db", proc, fakeFetch, "http://example", "token", {timeout: () => undefined}, Date, (fn) => fn()), true);
await assert.rejects(() => stop(async () => '{"pid":123}', {join: (...x) => x.join("/")}, "/db", { pid: 999, kill: () => { throw gone(); } }, fakeFetch, "http://example", "token", {timeout: () => undefined}, Date, (fn) => fn()), /مالک ثبت‌شده/);
let clock = 0;
await assert.rejects(() => stop(async () => '{"pid":123}', {join: (...x) => x.join("/")}, "/db", { pid: 999, kill() {} }, fakeFetch, "http://example", "token", {timeout: () => undefined}, {now: () => (clock += 60000)}, (fn) => fn()), /هنوز فعال/);
console.log("PASS | update rollback fails closed unless DB owner has stopped; launcher preserves hand-off token");
