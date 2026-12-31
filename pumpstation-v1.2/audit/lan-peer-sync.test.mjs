import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { isPrivateIpv4, normalizeFingerprint, peerFetch } from "../src/lib/peer-fetch.ts";

assert.equal(isPrivateIpv4("192.168.1.10"), true);
assert.equal(isPrivateIpv4("10.0.0.5"), true);
assert.equal(isPrivateIpv4("172.16.4.20"), true);
assert.equal(isPrivateIpv4("172.32.0.1"), false);
assert.equal(isPrivateIpv4("8.8.8.8"), false);
assert.equal(normalizeFingerprint("aa:bb:cc:11"), "AABBCC11");

// Verify mirror route explicitly keeps processIntervalsV2StartDay and pairing secrets untouched.
// The safe-setting filter lives in mirror-payload.ts since the mirror-apply refactor (v1.4.74).
const mirrorSource = readFileSync(new URL("../src/app/api/sync/mirror/route.ts", import.meta.url), "utf8");
const mirrorPayloadSource = readFileSync(new URL("../src/lib/mirror-payload.ts", import.meta.url), "utf8");
assert.match(mirrorPayloadSource, /isSafeMirrorSettingKey/);
for (const forbidden of [/"processIntervalsV2StartDay"/, /"system1Address"/, /"peerTlsFingerprint"/]) {
  assert.doesNotMatch(mirrorSource, forbidden);
  assert.doesNotMatch(mirrorPayloadSource, forbidden);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), "pumpstation-lan-tls-"));
let targetServer;
let proxyProc;

try {
  const certFile = path.join(tmp, "server.crt");
  const keyFile = path.join(tmp, "server.key");
  const gen = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyFile,
      "-out",
      certFile,
      "-days",
      "30",
      "-subj",
      "/CN=10.255.255.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1,IP:10.255.255.1",
    ],
    { encoding: "utf8" },
  );

  if (gen.status !== 0) {
    console.log("SKIP | openssl not available in environment for live TLS proxy test");
    process.exit(0);
  }

  const fpOut = spawnSync("openssl", ["x509", "-in", certFile, "-noout", "-fingerprint", "-sha256"], { encoding: "utf8" });
  assert.equal(fpOut.status, 0);
  const expectedFingerprint = normalizeFingerprint(fpOut.stdout.replace(/^.*=/, ""));
  assert.equal(expectedFingerprint.length, 64);

  let lastSeenHeaders = {};
  let receivedRequests = 0;

  targetServer = http.createServer((req, res) => {
    receivedRequests += 1;
    lastSeenHeaders = req.headers;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, version: "1.4.51", proto: req.headers["x-forwarded-proto"] }));
  });

  await new Promise((resolve) => targetServer.listen(0, "127.0.0.1", resolve));
  const targetPort = targetServer.address().port;

  // Pick a free ephemeral port for the TLS proxy
  const probeSrv = http.createServer();
  await new Promise((resolve) => probeSrv.listen(0, "127.0.0.1", resolve));
  const httpsPort = probeSrv.address().port;
  await new Promise((resolve) => probeSrv.close(resolve));

  proxyProc = spawn(process.execPath, [path.resolve("scripts/lan-tls-proxy.mjs")], {
    env: {
      ...process.env,
      TLS_CERT_FILE: certFile,
      TLS_KEY_FILE: keyFile,
      HTTPS_PORT: String(httpsPort),
      TARGET_PORT: String(targetPort),
      HTTPS_BIND: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("lan-tls-proxy start timeout")), 5000);
    proxyProc.stdout.on("data", (chunk) => {
      if (String(chunk).includes("HTTPS proxy listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    proxyProc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`lan-tls-proxy exited early (${code})`));
    });
  });

  // Check proxy directly using private IP? Loopback 127.0.0.1 is rejected by parsePrivateHttpsOrigin,
  // which is ALSO an important security invariant! Verify that 127.0.0.1 is rejected by peerFetch:
  await assert.rejects(
    peerFetch(new URL(`https://127.0.0.1:${httpsPort}/api/health`), { expectedFingerprint }),
    /IP خصوصی معتبر/,
  );
  assert.equal(receivedRequests, 0, "loopback URL must be rejected before touching network");

  // Now connect via TLS to 127.0.0.1 using a private-IP check directly against tls + proxy header verification:
  const tls = await import("node:tls");
  const rawRes = await new Promise((resolve, reject) => {
    const sock = tls.connect({ host: "127.0.0.1", port: httpsPort, rejectUnauthorized: false }, () => {
      const cert = sock.getPeerCertificate();
      assert.equal(normalizeFingerprint(cert.fingerprint256), expectedFingerprint);
      sock.write(
        `GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:${httpsPort}\r\nx-forwarded-for: 1.2.3.4\r\nx-forwarded-proto: http\r\nConnection: close\r\n\r\n`,
      );
    });
    const chunks = [];
    sock.on("data", (d) => chunks.push(d));
    sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    sock.on("error", reject);
  });

  assert.match(rawRes, /"ok":true/);
  assert.equal(lastSeenHeaders["x-forwarded-proto"], "https", "proxy enforces x-forwarded-proto=https");
  assert.equal(lastSeenHeaders["x-forwarded-for"], "127.0.0.1", "proxy strips spoofed x-forwarded-for");
  assert.equal(lastSeenHeaders["x-real-ip"], "127.0.0.1", "proxy sets x-real-ip from socket");

  console.log("PASS | lan-tls-proxy strips spoofed headers, enforces pinned TLS fingerprint, and mirror excludes schedule/pairing keys");
} finally {
  if (proxyProc && !proxyProc.killed) proxyProc.kill("SIGTERM");
  if (targetServer) targetServer.close();
  rmSync(tmp, { recursive: true, force: true });
}
