import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const mirrorSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/mirror.ts"), "utf8");
assert.ok(mirrorSrc.includes("resolveBackupArtifact"), "mirror.ts must resolve backup artifacts from both BACKUP_DIR and named daily folders");
assert.ok(mirrorSrc.includes("sourceFile: artifactPath"), "mirror.ts must expose sourceFile for physical verification");

const alertsSrc = fs.readFileSync(path.join(process.cwd(), "src/components/AlertsTab.tsx"), "utf8");
assert.ok(!alertsSrc.includes('state.me.role === "admin" && localInfo?.role === "secondary"'), "discover/pair controls must be available on primary as well as secondary");
assert.ok(alertsSrc.includes("جستجوی خودکار سیستم ۲ در شبکه"), "primary UI must offer System 2 discovery");
assert.ok(alertsSrc.includes("await pairWithAddress(peerTarget)"), "manual save should pin peer TLS fingerprint when target is provided");

const actionsSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/actions/route.ts"), "utf8");
assert.ok(actionsSrc.includes("clean.peerTlsFingerprint = \"\""), "clearing peer addresses should clear stale peerTlsFingerprint");

console.log("mirror-and-peer.test.mjs: ALL PASS");
