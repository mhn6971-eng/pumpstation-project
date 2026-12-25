import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { parseWinccFileToPreview } = await import("../src/lib/wincc-import.ts");

// 1. Single-series WinCC file with generic header binds cleanly to forcedTargetId (e.g. M-03 T7 or PIT-001)
{
  const csv = [
    "Trend 1 Time,Trend 1 ValueY",
    "26/11/27 12:00:00 PM,67.5",
    "26/11/27 1:15:00 PM,68.2",
  ].join("\n");

  const previewMotorT7 = await parseWinccFileToPreview({
    fileName: "M03_T7.csv",
    buffer: Buffer.from(csv, "utf8"),
    samplingMode: "all",
    forcedTargetId: "motor:M-03:T7",
    onlyForcedTarget: true,
  });
  assert.equal(previewMotorT7.discoveredTags[0].targetId, "motor:M-03:T7");
  assert.equal(previewMotorT7.hourlyRows.length, 2);
  assert.equal(previewMotorT7.hourlyRows[0].targetId, "motor:M-03:T7");
  assert.equal(previewMotorT7.hourlyRows[1].value, 68.2);

  const previewProcess = await parseWinccFileToPreview({
    fileName: "PIT001.csv",
    buffer: Buffer.from(csv, "utf8"),
    samplingMode: "hourly",
    forcedTargetId: "process:PIT-001",
    onlyForcedTarget: true,
  });
  assert.equal(previewProcess.hourlyRows.length, 1);
  assert.equal(previewProcess.hourlyRows[0].targetId, "process:PIT-001");
}

// 2. Multi-column file with onlyForcedTarget=true extracts only the requested tag
{
  const multi = [
    "DateTime,PIT-001,M1_I1,M1_T1",
    "1405/08/13 12:00,3.6,101.4,69.5",
    "1405/08/13 18:00,3.8,103.2,71.1",
  ].join("\n");
  const onlyI1 = await parseWinccFileToPreview({
    fileName: "multi.csv",
    buffer: Buffer.from(multi, "utf8"),
    samplingMode: "hourly",
    forcedTargetId: "motor:M-01:I1",
    onlyForcedTarget: true,
  });
  assert.equal(onlyI1.hourlyRows.length, 2);
  assert.ok(onlyI1.hourlyRows.every((r) => r.targetId === "motor:M-01:I1"));
  assert.equal(onlyI1.records.length, 2);
  assert.ok(onlyI1.records.every((r) => r.tag === "M-01" && r.param === "I1"));
}

// 3. UI & API wiring for chat upgrades, 48h TTL, sliding session, station PINs, and per-tag file/folder chart loading
{
  const chatRoute = fs.readFileSync(path.join(process.cwd(), "src/app/api/peer-chat/route.ts"), "utf8");
  const chatBox = fs.readFileSync(path.join(process.cwd(), "src/components/PeerChatBox.tsx"), "utf8");
  const sessions = fs.readFileSync(path.join(process.cwd(), "src/lib/sessions.ts"), "utf8");
  const seed = fs.readFileSync(path.join(process.cwd(), "src/db/seed.ts"), "utf8");
  const dash = fs.readFileSync(path.join(process.cwd(), "src/components/Dashboard.tsx"), "utf8");
  const motorDetail = fs.readFileSync(path.join(process.cwd(), "src/components/MotorDetail.tsx"), "utf8");
  const chartModal = fs.readFileSync(path.join(process.cwd(), "src/components/ChartModal.tsx"), "utf8");
  const tagLoader = fs.readFileSync(path.join(process.cwd(), "src/components/TagWinccLoader.tsx"), "utf8");

  assert.ok(chatRoute.includes("48 * 60 * 60 * 1000"));
  assert.ok(chatRoute.includes("pruneExpiredChatMessages"));
  assert.ok(chatRoute.includes("typing"));
  assert.ok(chatBox.includes("سیستم 1 (اتاق کنترل بالا)"));
  assert.ok(chatBox.includes("سیستم 2 (اتاق کنترل پایین)"));
  assert.ok(chatBox.includes("در حال ارسال"));
  assert.ok(chatBox.includes("رسیده"));
  assert.ok(chatBox.includes("در حال تایپ"));
  assert.ok(chatBox.includes("1500"));

  assert.ok(sessions.includes("365 * 24 * 60 * 60 * 1000"));
  assert.ok(sessions.includes("needsRenew"));
  assert.ok(seed.includes("5597") && seed.includes("8926") && seed.includes("8185") && seed.includes("9766"));

  assert.ok(dash.includes("openLoaderInitially"));
  assert.ok(motorDetail.includes("openLoaderInitially"));
  assert.ok(chartModal.includes("TagWinccLoader"));
  assert.ok(tagLoader.includes("/api/wincc-import") && tagLoader.includes("/api/wincc-os?scan=1"));

  const registryTab = fs.readFileSync(path.join(process.cwd(), "src/components/RegistryTab.tsx"), "utf8");
  const techGuides = fs.readFileSync(path.join(process.cwd(), "src/components/TechnicalGuides.tsx"), "utf8");
  const catalogPath = path.join(process.cwd(), "public/equipment-catalogs/siemens-1800kw-motor-catalog-fa-116p.pdf");
  if (fs.existsSync(catalogPath)) {
    const head = fs.readFileSync(catalogPath).subarray(0, 5).toString("ascii");
    assert.equal(head, "%PDF-", "1800kW motor catalog PDF must be a valid PDF file");
  } else {
    // CODE_ALL_FA.txt by design excludes public/ binaries, and the 42MB catalog PDF is
    // gitignored (it ships inside the Drive update ZIPs). Its presence in the actual
    // distribution ZIP is verified at packaging time, not in this extracted-bundle test.
    console.log("SKIP | 1800kW catalog PDF absent in this bundle (public/ binaries excluded; PDF ships in Drive update ZIPs)");
  }
  assert.ok(registryTab.includes("siemens-1800kw-motor-catalog-fa-116p.pdf"));
  assert.ok(motorDetail.includes("siemens-1800kw-motor-catalog-fa-116p.pdf"));
  assert.ok(techGuides.includes("siemens-1800kw-motor-catalog-fa-116p.pdf"));
}

console.log("tag-chart-and-chat-v1456.test.mjs: ALL PASS");
