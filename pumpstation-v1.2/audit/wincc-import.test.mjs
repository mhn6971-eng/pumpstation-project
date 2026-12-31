import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { autoMapWinccTag, getWinccTargetOptions, parseWinccFileToPreview, parseWinccTimestamp, winccTargetToId } from "../src/lib/wincc-import.ts";
import { mergeOperatorAndWinccTrendPoints } from "../src/lib/wincc-hourly.ts";

// Helper to build a minimal valid .xlsx ZIP archive in memory (stored or deflated entries)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    locals.push(local, compBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

// 1. Auto-mapping of WinCC tag names
assert.equal(winccTargetToId(autoMapWinccTag("FIT_001")), "process:FIT-001");
assert.equal(winccTargetToId(autoMapWinccTag("PumpStation.PIT-002.PV")), "process:PIT-002");
assert.equal(winccTargetToId(autoMapWinccTag("M1_I1")), "motor:M-01:I1");
assert.equal(winccTargetToId(autoMapWinccTag("M02_BRG_P_DE")), "motor:M-02:BRG-P-DE");
assert.equal(winccTargetToId(autoMapWinccTag("Total_Daily_Flow")), "total:TOTAL-FIT");

// 2. Timestamp parsing: Gregorian, Jalali, Persian digits, operational day shift (00:00-05:59 belongs to previous day!)
// Operational day slots in jalali.ts: 0 = 12:00, 1 = 18:00, 2 = 00:00, 3 = 06:00
{
  const g1 = parseWinccTimestamp("2026-11-04 12:00:00", "tehran");
  assert.ok(g1);
  assert.equal(g1.day, "1405/08/13");
  assert.equal(g1.intervalIndex, 0); // 12:00

  const gNight = parseWinccTimestamp("2026-11-04 00:15:00", "tehran");
  assert.ok(gNight);
  assert.equal(gNight.day, "1405/08/12"); // 00:15 belongs to previous operational day
  assert.equal(gNight.intervalIndex, 2); // 00:00

  const j1 = parseWinccTimestamp("۱۴۰۵/۰۸/۱۳ ۱۸:۱۰:۰۰", "tehran");
  assert.ok(j1);
  assert.equal(j1.day, "1405/08/13");
  assert.equal(j1.intervalIndex, 1); // 18:00
}

// 3. WinCC Tag Logging long CSV (UTF-16LE with BOM, semicolon delimiter, dd.MM.yyyy HH:mm:ss)
{
  const csv = [
    '"VarName";"TimeString";"VarValue";"Validity"',
    '"FIT_001";"04.11.2026 06:00:00";425.5;1',
    '"M01_I1";"04.11.2026 12:00:00";98.4;1',
    '"PIT_002";"04.11.2026 18:00:00";999;1', // out of range
    '"UNKNOWN_PLC_TAG";"04.11.2026 12:00:00";12;1',
  ].join("\r\n");
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(csv, "utf16le")]);
  const preview = await parseWinccFileToPreview({
    fileName: "wincc-taglog.csv",
    buffer: utf16,
  });
  assert.equal(preview.format, "long");
  assert.equal(preview.records.length, 2);
  assert.ok(preview.warnings.some((w) => w.includes("خارج از بازه")));
  assert.ok(preview.warnings.some((w) => w.includes("UNKNOWN_PLC_TAG")));

  // Override mapping for UNKNOWN_PLC_TAG and re-preview
  const previewMapped = await parseWinccFileToPreview({
    fileName: "wincc-taglog.csv",
    buffer: utf16,
    overrideMappings: { UNKNOWN_PLC_TAG: "process:PIT-001" },
  });
  assert.equal(previewMapped.records.length, 3);
}

// 4. Wide multi-column CSV with Jalali dates & saved mappings
{
  const wideCsv = [
    "DateTime,Custom_Flow_In,M2_Vibe,DailyTotal",
    "1405/08/13 06:00,450,2.3,",
    "1405/08/13 18:00,470,2.1,26500",
  ].join("\n");
  const preview = await parseWinccFileToPreview({
    fileName: "wide-export.csv",
    buffer: Buffer.from(wideCsv, "utf8"),
    savedMappings: {
      Custom_Flow_In: "process:FIT-001",
      M2_Vibe: "motor:M-02:VIB-P-DE",
      DailyTotal: "total:TOTAL-FIT",
    },
  });
  assert.equal(preview.format, "wide");
  assert.equal(preview.records.length, 5);
  assert.equal(preview.records[0].day, "1405/08/12");
  assert.equal(preview.records[0].intervalIndex, 3);
  assert.equal(preview.minDay, "1405/08/13");
  assert.equal(preview.maxDay, "1405/08/13");
}

// 5. Excel .xlsx parsing (sharedStrings + Excel serial date)
{
  // Excel serial date for 2026-11-04 12:00:00 (UTC/serial: days since 1899-12-30)
  const serial = (Date.UTC(2026, 10, 4, 12, 0, 0) - Date.UTC(1899, 11, 30)) / 86400_000;
  const sharedStrings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">
  <si><t>Time</t></si>
  <si><t>FIT-001</t></si>
  <si><t>PIT-002</t></si>
  <si><t>M01_I1</t></si>
</sst>`;
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="s"><v>2</v></c>
      <c r="D1" t="s"><v>3</v></c>
    </row>
    <row r="2">
      <c r="A2"><v>${serial}</v></c>
      <c r="B2"><v>430</v></c>
      <c r="C2"><v>21.5</v></c>
      <c r="D2"><v>104.2</v></c>
    </row>
  </sheetData>
</worksheet>`;
  const xlsxBuf = buildZip([
    { name: "xl/sharedStrings.xml", data: sharedStrings },
    { name: "xl/worksheets/sheet1.xml", data: sheet1 },
  ]);
  const preview = await parseWinccFileToPreview({
    fileName: "wincc-report.xlsx",
    buffer: xlsxBuf,
  });
  assert.equal(preview.format, "wide");
  assert.equal(preview.records.length, 3);
  assert.equal(preview.records[0].day, "1405/08/13");
  assert.equal(preview.records[0].intervalIndex, 0); // 12:00 -> slot 0
}

// 6. WinCC OnlineTrendControl paired-column CSV inside ZIP (1-second data -> 24 hourly values 1:00..24:00)
{
  const lines = ["Trend 1 Time,Trend 1 ValueY,Connection Error Time,Connection Error ValueY"];
  // Build 26 hours across 26/11/26 23:59:58 .. 26/11/28 00:00:05
  // Explicitly include every second around each hour from 26/11/27 12:00:00 AM through 26/11/28 12:00:00 AM (25 top-of-hour points)
  const hrs = [
    ["26/11/27 12:00:00 AM", 99],
    ["26/11/27 12:00:01 AM", 88],
    ["26/11/27 1:00:00 AM", 101],
    ["26/11/27 2:00:00 AM", 102],
    ["26/11/27 6:00:00 AM", 106],
    ["26/11/27 12:00:00 PM", 112],
    ["26/11/27 6:00:00 PM", 118],
    ["26/11/27 11:00:00 PM", 123],
    ["26/11/28 12:00:00 AM", 124],
    ["26/11/28 1:00:00 AM", 125],
  ];
  for (let i = 0; i < hrs.length; i += 1) {
    const connT = i === 0 ? "26/11/27 4:23:59 AM" : "";
    const connV = i === 0 ? "0" : "";
    lines.push(`${hrs[i][0]},${hrs[i][1]},${connT},${connV}`);
  }
  const zipBuf = buildZip([{ name: "ControlSample.csv", data: lines.join("\r\n") }]);
  const preview = await parseWinccFileToPreview({
    fileName: "ControlSample.zip",
    buffer: zipBuf,
    samplingMode: "hourly",
  });
  assert.equal(preview.format, "trend_pairs");
  assert.equal(preview.hourlyRows.length, 9);
  const nov27 = preview.hourlyPivot.find((r) => r.gregorianDay === "2026-11-27");
  assert.ok(nov27);
  assert.equal(nov27.jalaliDay, "1405/09/06");
  assert.equal(nov27.hours[1], 101);
  assert.equal(nov27.hours[12], 112);
  assert.equal(nov27.hours[23], 123);
  assert.equal(nov27.hours[24], 124); // midnight 26/11/28 12:00 AM is 24:00 of 26/11/27
}

// 7. Coverage of all requested WinCC target options (M-01..M-08 I1..I3 & T1..T10, PIT-001, PIT-002, FIT-001, LT-01, LT-02, TOTAL-FIT)
{
  const opts = getWinccTargetOptions();
  const ids = new Set(opts.map((o) => o.id));
  for (const p of ["process:PIT-001", "process:PIT-002", "process:FIT-001", "process:LT-01", "process:LT-02", "total:TOTAL-FIT"]) {
    assert.ok(ids.has(p), `Missing target option ${p}`);
  }
  for (let m = 1; m <= 8; m += 1) {
    const tag = `M-0${m}`;
    for (const c of ["I1", "I2", "I3"]) assert.ok(ids.has(`motor:${tag}:${c}`), `Missing ${tag} ${c}`);
    for (let t = 1; t <= 10; t += 1) assert.ok(ids.has(`motor:${tag}:T${t}`), `Missing ${tag} T${t}`);
  }
}

// 8. Operator coexistence vs exact-time priority rule:
// - Operator at 13:02 + WinCC at 13:00 -> keep BOTH (13:00 WinCC + 13:02 operator)
// - Operator at 13:00 + WinCC at 13:00 -> WinCC overrides at 13:00
{
  const merged = mergeOperatorAndWinccTrendPoints({
    operatorRows: [
      { day: "1405/09/06", intervalIndex: 0, value: 410, shiftKey: "shiftA", recordedAt: "1405/09/06 13:02:10", slotLabel: "۱۲:۰۰" },
      { day: "1405/09/06", intervalIndex: 1, value: 390, shiftKey: "shiftB", recordedAt: "1405/09/06 18:00:00", slotLabel: "۱۸:۰۰" },
    ],
    winccDays: [
      { jalaliDay: "1405/09/06", hours: { "13": 425, "18": 430 } },
    ],
  });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].y, 425);
  assert.equal(merged[0].shift, "WinCC");
  assert.equal(merged[0].slotLabel, "۱۳:۰۰");
  assert.equal(merged[1].y, 410);
  assert.equal(merged[1].shift, "shiftA");
  assert.equal(merged[1].slotLabel, "۱۳:۰۲");
  assert.equal(merged[2].y, 430); // exact 18:00 collision -> WinCC takes priority
  assert.equal(merged[2].shift, "WinCC");
}

// 9. UI & API wiring checks
{
  const appShellSrc = readFileSync(path.join(process.cwd(), "src/components/AppShell.tsx"), "utf8");
  const adminSrc = readFileSync(path.join(process.cwd(), "src/components/AdminTab.tsx"), "utf8");
  const proxySrc = readFileSync(path.join(process.cwd(), "src/proxy.ts"), "utf8");
  assert.ok(appShellSrc.includes("WinccReportTab") && appShellSrc.includes("گزارش WinCC"));
  assert.ok(adminSrc.includes('goTab("wincc")'));
  assert.ok(proxySrc.includes("/api/wincc-import"));
}

// 10. Gregorian MM/DD/YY -> Jalali conversion check (11/28/26 -> 1405/09/07)
{
  const mdyCsv = Buffer.from(
    `"Trend 1 Time","Trend 1 ValueY"\n"11/28/26 1:00:00 PM",380\n`,
    "utf8",
  );
  const p = await parseWinccFileToPreview({
    fileName: "mdy.csv",
    buffer: mdyCsv,
    tzMode: "tehran",
    samplingMode: "hourly",
  });
  assert.equal(p.hourlyRows.length, 1);
  assert.equal(p.hourlyRows[0].jalaliDay, "1405/09/07");
  assert.equal(p.hourlyRows[0].gregorianDay, "2026-11-28");
}


// Dense Gregorian trend file (minute samples) -> exactly one value per hour, forced tag only
{
  const rows = ['"Trend 1 Time","Trend 1 ValueY"'];
  for (let h = 3; h <= 5; h += 1) {
    for (let m = 0; m < 60; m += 1) {
      rows.push(`"2026-12-29 ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00",${h * 10 + m}`);
    }
  }
  const p = await parseWinccFileToPreview({
    fileName: "dense-gregorian.csv",
    buffer: Buffer.from(rows.join("\n"), "utf8"),
    tzMode: "tehran",
    samplingMode: "hourly",
    forcedTargetId: "process:PIT-002",
    onlyForcedTarget: true,
  });
  assert.equal(p.hourlyRows.length, 3); // 03:00, 04:00, 05:00 — one per hour
  const byHour = [...p.hourlyRows].sort((a, b) => a.hour1to24 - b.hour1to24);
  assert.deepEqual(byHour.map((r) => r.value), [30, 40, 50]); // exact :00 samples win
  assert.ok(p.hourlyRows.every((r) => r.targetId === "process:PIT-002"));
  assert.equal(p.hourlyRows[0].jalaliDay, "1405/10/08"); // 2026-12-29 Gregorian -> Jalali
  assert.equal(p.minDay, "1405/10/08");
}

// Multi-series long file + forced target: only the chosen tag is kept; dd.MM.yyyy Gregorian; decimal comma
{
  const csv = [
    '"VarName";"TimeString";"VarValue";"Validity"',
    '"FIT_001";"29.12.2026 06:00:00";400;1',
    '"PIT_002";"29.12.2026 06:00:00";20,5;1',
    '"FIT_001";"29.12.2026 07:00:00";410;1',
    '"PIT_002";"29.12.2026 07:00:00";21;1',
  ].join("\r\n");
  const p = await parseWinccFileToPreview({
    fileName: "multi.csv",
    buffer: Buffer.from(csv, "utf8"),
    tzMode: "tehran",
    samplingMode: "hourly",
    forcedTargetId: "process:PIT-002",
    onlyForcedTarget: true,
  });
  assert.equal(p.hourlyRows.length, 2);
  assert.ok(p.hourlyRows.every((r) => r.targetId === "process:PIT-002"));
  assert.deepEqual(p.hourlyRows.map((r) => r.value).sort((a, b) => a - b), [20.5, 21]);
  assert.equal(p.hourlyRows[0].jalaliDay, "1405/10/08");
}

console.log("wincc-import.test.mjs: ALL PASS");
