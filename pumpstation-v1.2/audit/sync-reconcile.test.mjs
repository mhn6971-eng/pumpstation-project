import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MIRROR_COLLECTIONS, mirrorPayloadCounts } from "../src/lib/mirror-collections.ts";
import { diffManifests, manifestFromMirror, manifestsEqual } from "../src/lib/sync-manifest.ts";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function emptyPayload() {
  const payload = { version: "1.4.74", sinceDay: "1404-01-01" };
  for (const name of MIRROR_COLLECTIONS) payload[name] = [];
  return payload;
}

// --- Identical inventories must compare equal on every collection ---
const a = emptyPayload();
a.motors.push({ id: 1, tag: "M-01", state: "on", totalHours: 1200 });
a.dailyTotals.push({ id: 5, day: "1404-10-01", value: 42 });
const b = emptyPayload();
b.motors.push({ id: 99, tag: "M-01", state: "on", totalHours: 1200 });
b.dailyTotals.push({ id: 77, day: "1404-10-01", value: 42 });

const manifestA = manifestFromMirror(a);
const manifestB = manifestFromMirror(b);
assert.equal(manifestsEqual(manifestA, manifestB), true, "same content with different local ids must be equal");
assert.equal(diffManifests(manifestA, manifestB).length, MIRROR_COLLECTIONS.length, "diff must cover every collection");
assert.equal(manifestA.collections.motors.count, 1);

// --- A row existing only on the peer must show as a count diff in that collection ---
b.motorReadings.push({ id: 3, tag: "M-01", day: "1404-10-01", intervalIndex: 4, param: "temp", value: 61 });
const manifestB2 = manifestFromMirror(b);
const diffs = diffManifests(manifestA, manifestB2);
const motorReadingDiff = diffs.find((d) => d.collection === "motorReadings");
assert.equal(motorReadingDiff.equal, false, "peer-only row must be detected");
assert.equal(motorReadingDiff.localCount, 0);
assert.equal(motorReadingDiff.peerCount, 1);
assert.equal(diffs.find((d) => d.collection === "motors").equal, true, "untouched collections stay equal");

// --- Same natural key but different content must change the hash ---
b.motors[0].totalHours = 1300;
const manifestB3 = manifestFromMirror(b);
assert.equal(diffs && diffManifests(manifestA, manifestB3).find((d) => d.collection === "motors").equal, false, "changed content must be detected");
assert.equal(diffManifests(manifestA, manifestB3).find((d) => d.collection === "motors").localCount, 1, "content change keeps the count");

// --- Row order must not matter ---
const c = emptyPayload();
c.dailyTotals.push({ id: 1, day: "1404-10-02", value: 1 }, { id: 2, day: "1404-10-01", value: 42 });
const d = emptyPayload();
d.dailyTotals.push({ id: 9, day: "1404-10-01", value: 42 }, { id: 8, day: "1404-10-02", value: 1 });
assert.equal(manifestsEqual(manifestFromMirror(c), manifestFromMirror(d)), true, "manifest hash must be order-independent");

// --- Payload counts helper used for received/sent reporting ---
assert.equal(mirrorPayloadCounts(b).motors, 1);
assert.equal(mirrorPayloadCounts(b).reports, 0);

// --- Manifest covers exactly the mirror collections ---
assert.equal(Object.keys(manifestA.collections).length, MIRROR_COLLECTIONS.length);
assert.equal(MIRROR_COLLECTIONS.length, 18, "station inventory is 18 collections");

// --- Reconcile routes: explicit codes instead of silent stuck queue ---
const reconcile = read("src/app/api/sync/reconcile/route.ts");
assert.match(reconcile, /export async function GET\(request: Request\)/, "manifest GET endpoint must exist");
assert.match(reconcile, /export async function POST\(\)/, "run endpoint must exist");
assert.match(reconcile, /version_mismatch/, "version mismatch on the peer must be reported explicitly");
assert.match(reconcile, /needs_auth/, "missing/expired peer session must be reported explicitly");
assert.match(reconcile, /fingerprint_mismatch/, "certificate pin mismatch must be reported explicitly");
assert.match(reconcile, /admin_required/, "full reconcile must be admin-only");
assert.match(reconcile, /\/api\/sync\/mirror\?full=1/, "repair must pull the FULL mirror, not only the 90-day window");
assert.match(reconcile, /\/api\/sync\/reconcile\/apply/, "repair must send local data back to the peer for applying");
assert.match(reconcile, /residual_diffs/, "unresolved differences after repair must be reported, not hidden");
assert.match(reconcile, /withSyncPullGate/, "reconcile must run under the exclusive pull gate");
assert.match(reconcile, /pairToken/, "reconcile peer calls must use the machine pair token (no user PIN)");
assert.doesNotMatch(reconcile, /return withSyncPullGate\(async/, "reconcile must not hold the pull gate across network round trips (simultaneous runs from both systems would deadlock)");
assert.match(reconcile, /withSyncPullGate\(\(\) => applyMirrorPayload/, "only the local apply must be gated");

const applyRoute = read("src/app/api/sync/reconcile/apply/route.ts");
assert.match(applyRoute, /admin_required/, "peer apply endpoint must require an admin session");
assert.match(applyRoute, /version_mismatch/, "peer apply endpoint must reject a different app version");
assert.match(applyRoute, /readBoundedJson/, "peer apply endpoint must use bounded JSON reads");
assert.match(applyRoute, /applyMirrorPayload/, "peer apply must reuse the shared mirror apply path");

// --- Shared apply/payload libs keep one behaviour for pull and reconcile ---
const applyLib = read("src/lib/mirror-apply.ts");
assert.match(applyLib, /export async function applyMirrorPayload/, "shared apply lib must exist");
const mirrorRoute = read("src/app/api/sync/mirror/route.ts");
assert.match(mirrorRoute, /applyMirrorPayload\(body\.mirror\)/, "periodic mirror pull must use the shared apply path");
assert.match(mirrorRoute, /buildMirrorPayload\(full\)/, "mirror GET must delegate payload building (windowed or full)");
assert.match(mirrorRoute, /searchParams\.get\("full"\)/, "mirror GET must support the full-history scope");

// --- UI: admin button + verdict/result surface in the connection panel ---
const alertsTab = read("src/components/AlertsTab.tsx");
assert.match(alertsTab, /بررسی کامل و یکسان‌سازی همهٔ موارد/, "connection panel must offer the full-check button");
assert.match(alertsTab, /runFullReconcile/, "connection panel must call the reconcile endpoint");

console.log("sync-reconcile.test.mjs PASS");
