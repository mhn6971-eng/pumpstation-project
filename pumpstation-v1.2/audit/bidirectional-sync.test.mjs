import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

// --- Role helpers: every node resolves its peer from its own role ---
const peerTarget = read("src/lib/peer-target.ts");
assert.match(peerTarget, /export function selfRole\(\)/, "selfRole helper must exist");
assert.match(peerTarget, /export function peerAddressFor\(/, "peerAddressFor helper must exist");
assert.match(peerTarget, /role === "primary" \? config\.system2Address : config\.system1Address/, "primary uses system2Address, secondary uses system1Address");

// --- Isolated peer-session store (primary's login on system 2) ---
const central = read("src/lib/central-session.ts");
for (const fn of ["peerCentralSessionFor", "setPeerCentralSession", "clearPeerCentralSession"]) {
  assert.match(central, new RegExp(`export function ${fn}\\(`), `${fn} must be exported`);
}
assert.match(central, /"\.peer"/, "peer sessions must persist under a separate file suffix");

// --- Mirror pull: active on BOTH roles, exclusive gate ---
const mirror = read("src/app/api/sync/mirror/route.ts");
assert.doesNotMatch(mirror, /فقط در سیستم دوم/, "mirror POST must not be secondary-only");
assert.match(mirror, /withSyncPullGate/, "mirror pull must run under the exclusive pull gate");
assert.match(mirror, /peerAddressFor\(role, cfg\)/, "mirror pull resolves the peer by role");
assert.match(mirror, /peerCentralSessionFor\(user\.key\)/, "primary pulls with its peer session");

// --- Push: active on BOTH roles ---
const push = read("src/app/api/sync/push/route.ts");
assert.doesNotMatch(push, /فقط روی سیستم دوم فعال است/, "push must not be secondary-only");
assert.match(push, /peerAddressFor\(role, config\)/, "push resolves the peer by role");
assert.match(push, /peerCentralSessionFor\(user\.key\)/, "primary pushes with its peer session");

// --- Connect: active on BOTH roles ---
const connect = read("src/app/api/sync/connect/route.ts");
assert.doesNotMatch(connect, /فقط روی سیستم دوم فعال است/, "connect must not be secondary-only");
assert.match(connect, /setPeerCentralSession\(/, "primary stores its peer session via connect");

// --- Pull endpoint delegates to the bidirectional mirror handler ---
const pull = read("src/app/api/sync/pull/route.ts");
assert.match(pull, /from "\.\.\/mirror\/route"/, "pull route must delegate to the mirror handler");
assert.doesNotMatch(pull, /410/, "pull route must no longer be disabled");

// --- Peer-surface settings never replicate ---
const actions = read("src/app/api/actions/route.ts");
assert.match(actions, /isSyncReplay/, "admin.settings must strip peer addresses on sync replay");
assert.match(actions, /idemRaw\.startsWith\("sync\/"\)/, "replay detection uses the sync/ idempotency prefix");

// --- Client: outbox staging + auto pull on BOTH roles ---
const shell = read("src/components/AppShell.tsx");
assert.doesNotMatch(shell, /nodeRole !== "secondary" \|\| !shouldQueueAction/, "staging must not be secondary-only");
assert.doesNotMatch(shell, /nodeRole !== "secondary" \|\| syncBusyRef/, "syncOutboxNow must not be secondary-only");
assert.match(shell, /Date\.now\(\) - lastMirrorAtRef\.current >= 10_000/, "periodic peer pull must run even with an empty outbox");

console.log("PASS | bidirectional sync: both nodes push and pull, peer sessions isolated, peer-surface settings never replicate");
