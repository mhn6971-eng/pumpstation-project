import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wincc-os-test-"));
process.env.SESSION_SECRET = "test-secret-for-wincc-os-folder-1234567890";
process.env.WINCC_OS_SECRET_FILE = path.join(tmpRoot, "wincc-os-secret.enc");

const {
  DEFAULT_WINCC_OS_CONFIG,
  computeBufferSha256,
  evaluateWinccStaleStatus,
  extractUncShareRoot,
  hasOsFolderPassword,
  isDuplicateOsFile,
  listWinccOsFolderFiles,
  loadOsFolderCredentials,
  pruneKnownHashes,
  readWinccOsFolderFile,
  sanitizeWinccOsFileName,
  saveOsFolderCredentials,
  validateWinccFolderPath,
} = await import("../src/lib/wincc-os.ts");

try {
  // 1. UNC share root parsing
  assert.equal(extractUncShareRoot("\\\\192.168.1.50\\WinCC_Export"), "\\\\192.168.1.50\\WinCC_Export");
  assert.equal(extractUncShareRoot("\\\\WINCC-OS\\Shared\\2026\\"), "\\\\WINCC-OS\\Shared");
  assert.equal(extractUncShareRoot("Z:\\WinCC_Export"), null);

  // 2. Folder path validation
  assert.equal(validateWinccFolderPath("\\\\192.168.1.50\\WinCC_Export\\"), "\\\\192.168.1.50\\WinCC_Export");
  assert.equal(validateWinccFolderPath("Z:\\WinCC_Export\\"), "Z:\\WinCC_Export");
  assert.throws(() => validateWinccFolderPath("\\\\192.168.1.50\\Share\\..\\Secret"));
  assert.throws(() => validateWinccFolderPath("relative/folder"));

  // 3. Filename & extension sanitization (blocks traversal & executables)
  assert.equal(sanitizeWinccOsFileName("Control1.zip"), "Control1.zip");
  assert.equal(sanitizeWinccOsFileName("daily_trend.CSV"), "daily_trend.CSV");
  assert.throws(() => sanitizeWinccOsFileName("../etc/passwd"));
  assert.throws(() => sanitizeWinccOsFileName("sub\\Control1.csv"));
  assert.throws(() => sanitizeWinccOsFileName("payload.ps1"));

  // 4. Encrypted credential persistence
  assert.equal(hasOsFolderPassword(), false);
  assert.equal(saveOsFolderCredentials({ username: "WinCCReader", password: "s3cr3t-password!" }), true);
  assert.equal(hasOsFolderPassword(), true);
  const creds = loadOsFolderCredentials();
  assert.deepEqual(creds, { username: "WinCCReader", password: "s3cr3t-password!" });
  assert.equal(saveOsFolderCredentials(null), true);
  assert.equal(hasOsFolderPassword(), false);

  // 5. Read-only folder scan + file read + alreadyImported tracking
  const shareDir = path.join(tmpRoot, "os-share");
  fs.mkdirSync(shareDir);
  fs.mkdirSync(path.join(shareDir, "nested-dir"));
  fs.writeFileSync(path.join(shareDir, "ignore.exe"), "nope");
  fs.writeFileSync(path.join(shareDir, "Control1.csv"), "Time,Val\n26/11/26 12:00:00,400\n");
  const st = fs.statSync(path.join(shareDir, "Control1.csv"));

  const scan1 = await listWinccOsFolderFiles(
    { ...DEFAULT_WINCC_OS_CONFIG, folderPath: shareDir },
    null,
  );
  assert.equal(scan1.connected, true);
  assert.equal(scan1.files.length, 1);
  assert.equal(scan1.files[0].name, "Control1.csv");
  assert.equal(scan1.files[0].alreadyImported, false);

  const fileBuf = await readWinccOsFolderFile(
    { ...DEFAULT_WINCC_OS_CONFIG, folderPath: shareDir },
    null,
    "Control1.csv",
  );
  assert.ok(fileBuf.buffer.toString("utf8").includes("400"));

  const scan2 = await listWinccOsFolderFiles(
    {
      ...DEFAULT_WINCC_OS_CONFIG,
      folderPath: shareDir,
      importedFiles: {
        "Control1.csv": {
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          importedAt: "1405/09/05 12:05",
          hourlySaved: 24,
        },
      },
    },
    null,
  );
  assert.equal(scan2.files[0].alreadyImported, true);

  // 5b. SHA-256 duplicate file detection & stale status evaluation
  const hashA = computeBufferSha256(fileBuf.buffer);
  const hashB = computeBufferSha256(Buffer.from("different content"));
  assert.equal(hashA.length, 64);
  const dupCfg = {
    ...DEFAULT_WINCC_OS_CONFIG,
    knownHashes: {
      [hashA]: { fileName: "Control1.csv", importedAt: "1405/09/05 12:05", hourlySaved: 24 },
    },
    importedFiles: {
      "Control1.csv": {
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
        importedAt: "1405/09/05 12:05",
        hourlySaved: 24,
        sha256: hashA,
      },
    },
  };
  assert.equal(isDuplicateOsFile(dupCfg, "Control1.csv", st.size, Math.round(st.mtimeMs), hashA), true);
  assert.equal(isDuplicateOsFile(dupCfg, "Control1_copy.csv", st.size, Math.round(st.mtimeMs), hashA), true);
  assert.equal(isDuplicateOsFile(dupCfg, "Control1.csv", st.size + 1, Math.round(st.mtimeMs) + 5000, hashB), false);

  const staleRecent = evaluateWinccStaleStatus({
    ...DEFAULT_WINCC_OS_CONFIG,
    folderPath: shareDir,
    lastSuccessImportMs: Date.now() - 5 * 60_000,
    staleWarnMinutes: 60,
  });
  assert.equal(staleRecent.stale, false);
  const staleOld = evaluateWinccStaleStatus({
    ...DEFAULT_WINCC_OS_CONFIG,
    folderPath: shareDir,
    lastSuccessImportMs: Date.now() - 120 * 60_000,
    staleWarnMinutes: 60,
  });
  assert.equal(staleOld.stale, true);

  // 5c. Default tzMode/samplingMode & knownHashes pruning
  assert.equal(DEFAULT_WINCC_OS_CONFIG.tzMode, "tehran");
  assert.equal(DEFAULT_WINCC_OS_CONFIG.samplingMode, "hourly");
  const manyHashes = Object.fromEntries(
    Array.from({ length: 10 }, (_, idx) => [`hash-${idx}`, { fileName: `f${idx}.csv`, importedAt: `1405/09/${String(idx + 1).padStart(2, "0")} 12:00`, hourlySaved: 1 }]),
  );
  const pruned = pruneKnownHashes(manyHashes, 4);
  assert.equal(Object.keys(pruned).length, 4);
  assert.ok("hash-9" in pruned);
  assert.ok(!("hash-0" in pruned));

  // 6. UI & API wiring checks
  const appShell = fs.readFileSync(path.join(process.cwd(), "src/components/AppShell.tsx"), "utf8");
  const reportTab = fs.readFileSync(path.join(process.cwd(), "src/components/WinccReportTab.tsx"), "utf8");
  const apiOs = fs.readFileSync(path.join(process.cwd(), "src/app/api/wincc-os/route.ts"), "utf8");
  const serviceOs = fs.readFileSync(path.join(process.cwd(), "src/lib/wincc-os-service.ts"), "utf8");
  const instr = fs.readFileSync(path.join(process.cwd(), "src/instrumentation.node.ts"), "utf8");
  assert.ok(appShell.includes('key: "wincc", label: "گزارش WinCC"'));
  assert.ok(appShell.includes("ps-wincc-os-config-changed"));
  assert.ok(reportTab.includes("/api/wincc-os"));
  assert.ok(reportTab.includes("tzMode"));
  assert.ok(reportTab.includes("samplingMode"));
  assert.ok(apiOs.includes("executeWinccOsPollBatch"));
  assert.ok(serviceOs.includes("commitWinccPreview"));
  assert.ok(serviceOs.includes("withIdempotencyLock"));
  assert.ok(instr.includes("executeWinccOsPollBatch"));

  console.log("wincc-os-folder.test.mjs: ALL PASS");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
