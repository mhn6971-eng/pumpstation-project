import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// --- Peer fetch gained a bounded binary download path (existing callers unchanged) ---
const peerFetch = read("src/lib/peer-fetch.ts");
assert.match(peerFetch, /bytes: \(\) => Promise<Uint8Array>/, "PeerFetchResponse must expose raw bytes");
assert.match(peerFetch, /maxResponseBytes/, "peerFetch must enforce an optional response size cap");
assert.match(peerFetch, /حجم پاسخ سیستم مقابل بیش از حد مجاز است/, "oversized peer responses must abort with a clear error");

// --- Serving endpoints are authenticated and reuse the cached bundle builder ---
const manifestRoute = read("src/app/api/sync/update/manifest/route.ts");
assert.match(manifestRoute, /getSessionUser/, "manifest endpoint must require a local session");
assert.match(manifestRoute, /ensurePeerUpdateBundle/, "manifest must come from the cached bundle builder");
const packageRoute = read("src/app/api/sync/update/package/route.ts");
assert.match(packageRoute, /getSessionUser/, "package endpoint must require a local session");
assert.match(packageRoute, /peerUpdateBundleStream/, "package endpoint must stream the cached bundle file");

// --- Receiver: strictly-newer gate, hash pinning, structure inspection, traversal guard, backoff, dry-run ---
const lib = read("src/lib/peer-update.ts");
assert.match(lib, /isNewerVersion\(manifest\.version, APP_VERSION\)/, "only strictly newer peer versions apply");
assert.match(lib, /createHash\("sha256"\)/, "downloaded package must be SHA-256 verified");
assert.match(lib, /inspectUpdateZip\(buffer\)/, "package structure must be inspected before extraction");
assert.match(lib, /info\.version !== manifest\.version/, "inner package version must match the manifest");
assert.match(lib, /MAX_PACKAGE_BYTES/, "download must be size-capped");
assert.match(lib, /FAILURE_BACKOFF_MS/, "failed attempts must back off instead of looping");
assert.match(lib, /dest\.startsWith\(stageRoot \+ path\.sep\)/, "extraction must stay inside the staging directory");
assert.match(lib, /PUMPSTATION_PEER_UPDATE_DRYRUN/, "dry-run mode must stage without launching the updater");
assert.match(lib, /process\.platform !== "win32"/, "Windows updater launches only on win32");
assert.match(lib, /powershell\.exe/, "the proven update-windows.ps1 path is launched detached");
assert.doesNotMatch(lib, /["'`][^"'`\n]*update-runner\.mjs/, "the disabled legacy runner must never be referenced as an executable path");

// --- Bundle file set mirrors scripts/package-update.py ---
assert.match(lib, /CODE_ALL_FA\.txt/, "bundle root files must mirror the release packager");
assert.match(lib, /"src", "public", "scripts", "audit", "docs", "drizzle", "deploy"/, "bundle directories must mirror the release packager");
assert.match(lib, /zipStored\(entries\)/, "bundle entries must be stored (same as the release packager)");

// --- The embedded Windows updater copy stays identical to the repo-root script ---
const embeddedPs1 = path.join(root, "scripts/update-windows.ps1");
assert.ok(existsSync(embeddedPs1), "scripts/update-windows.ps1 must exist inside the app bundle");
const rootPs1 = path.join(root, "..", "update-windows.ps1");
if (existsSync(rootPs1)) {
  assert.deepEqual(readFileSync(embeddedPs1), readFileSync(rootPs1), "embedded update-windows.ps1 must byte-match the repo-root updater");
}

// --- peerAutoUpdate is a per-node surface setting ---
const domain = read("src/lib/domain.ts");
assert.match(domain, /peerAutoUpdate: boolean/, "Settings must carry peerAutoUpdate");
assert.match(domain, /peerAutoUpdate: true/, "peer auto-update defaults to on");
const actions = read("src/app/api/actions/route.ts");
assert.match(actions, /clean\.peerAutoUpdate = incoming\.peerAutoUpdate/, "admin.settings must accept peerAutoUpdate locally");
assert.match(actions, /!isSyncReplay && typeof incoming\.peerAutoUpdate === "boolean"/, "peerAutoUpdate must never replicate from the peer");

// --- Health advertises availability; shell triggers the receiver automatically ---
const health = read("src/lib/peer-health.ts");
assert.match(health, /updateAvailable/, "peer health must report updateAvailable");
assert.match(health, /isNewerVersion\(serverVersion, APP_VERSION\)/, "updateAvailable requires a newer peer version");
const shell = read("src/components/AppShell.tsx");
assert.match(shell, /data\.updateAvailable/, "AppShell poll must react to updateAvailable");
assert.match(shell, /\/api\/sync\/update\/apply/, "AppShell must call the peer-update apply endpoint");
// Auto-update must retry instead of burning its single per-load attempt,
// and must not wait for a user PIN session (machine pair token + server-side
// background checker do the job even with no browser open).
assert.match(shell, /data\.updateAvailable && data\.serverVersion/, "AppShell must react to updateAvailable without a PIN session");
assert.doesNotMatch(shell, /data\.updateAvailable && data\.serverVersion && data\.sessionReady/, "auto peer-update must not be gated on a user PIN session");
assert.match(shell, /peerUpdateAttemptedRef\.current\.get\(version\)/, "auto peer-update must schedule the next attempt time");
assert.match(shell, /retryAfterMs/, "auto peer-update must honour the server deferral backoff");
assert.doesNotMatch(shell, /peerUpdateAttemptedRef\.current\.has\(/, "the one-shot attempted-set must be gone");

// --- PIN-free machine trust: pair token + server-side background checker ---
const pairTokenLib = read("src/lib/pair-token.ts");
assert.match(pairTokenLib, /PAIR_TOKEN_HEADER = "x-pumpstation-pair-token"/, "pair token header must be defined");
assert.match(pairTokenLib, /ensurePairTrust/, "machine trust must establish without a user PIN");
const background = read("src/lib/peer-update-background.ts");
assert.match(background, /runBackgroundPeerUpdateCheck/, "server-side background peer-update checker must exist");
assert.match(background, /probeLanPeer/, "background check must auto-pin the peer fingerprint when missing");
const instrumentation = read("src/instrumentation.node.ts");
assert.match(instrumentation, /__pumpstationPeerUpdateTimer/, "background checker must be registered at server startup");
assert.match(instrumentation, /runBackgroundPeerUpdateCheck/, "instrumentation must run the background checker");
const serveManifest = read("src/app/api/sync/update/manifest/route.ts");
assert.match(serveManifest, /hasValidPairToken/, "update serving must accept the pair token");
const servePackage = read("src/app/api/sync/update/package/route.ts");
assert.match(servePackage, /hasValidPairToken/, "package serving must accept the pair token");
const receiverApply = read("src/app/api/sync/update/apply/route.ts");
assert.match(receiverApply, /ensurePairTrust/, "receiver must establish machine trust without a PIN session");
assert.match(receiverApply, /pairToken/, "receiver must pass the pair token to the downloader");
const peerUpdateLib = read("src/lib/peer-update.ts");
assert.match(peerUpdateLib, /updater-\$\{manifest\.version\}\.log/, "detached updater output must be captured to a log file");
const proxyNx = read("src/proxy.ts");
assert.match(proxyNx, /isReconcileApply/, "proxy must exempt reconcile-apply from the 256KB body cap");
if (existsSync(path.join(root, "..", "update-windows.ps1"))) {
  const rootPs1 = read("../update-windows.ps1");
  assert.match(rootPs1, /GetFolderPath\('Startup'\)/, "updater must register Windows sign-in autostart");
}

console.log("PASS | peer program update: authenticated serving, pinned download, hash+structure verify, staged apply with backoff");
