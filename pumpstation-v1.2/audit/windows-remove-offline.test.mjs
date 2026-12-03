import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const readRoot = (name) => readFile(new URL(name, root), "utf8");
const [removeScript, removeBat, repairScript, repairBat, installer, packager, guide] = await Promise.all([
  readRoot("Remove-Pumpstation.ps1"), readRoot("Remove-Pumpstation.bat"),
  readRoot("Repair-Pumpstation-Launcher.ps1"), readRoot("Repair-Pumpstation-Launcher.bat"),
  readRoot("install-windows.ps1"), readRoot("package-windows.ps1"),
  readRoot("INSTALL-WINDOWS-FA.md"),
]);
for (const path of ["Remove-Pumpstation.ps1", "Repair-Pumpstation-Launcher.ps1", "install-windows.ps1", "launch-pumpstation.ps1", "pumpstation-v1.2/launch-pumpstation.ps1"]) {
  const bytes = await readRoot(path);
  const buffer = Buffer.from(bytes, "utf8");
  assert.ok(buffer.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), `${path} needs UTF-8 BOM for Windows PowerShell 5.1`);
}
for (const path of ["launch-pumpstation.ps1", "pumpstation-v1.2/launch-pumpstation.ps1", "Repair-Pumpstation-Launcher.ps1"]) {
  const buffer = Buffer.from(await readRoot(path), "utf8");
  assert.ok(buffer.subarray(3).every((byte) => byte <= 0x7f), `${path} must be ASCII-only after the UTF-8 BOM to survive re-encoding by Windows tools`);
}
assert.equal(await readRoot("launch-pumpstation.ps1"), await readRoot("pumpstation-v1.2/launch-pumpstation.ps1"), "root and app launchers must stay byte-for-byte aligned");
assert.match(removeScript, /Type REMOVE/);
assert.match(removeScript, /dataRoot/);
assert.match(removeScript, /Database, operator settings\/PINs, reports, attachments, archives, and backups remain/);
assert.match(removeScript, /Join-Path \$installRoot 'app'/);
assert.match(removeScript, /Join-Path \$installRoot 'runtime'/);
assert.match(removeScript, /Join-Path \$installRoot 'cache'/);
assert.doesNotMatch(removeScript, /Remove-Item[^\n]*\$dataRoot/i);
assert.match(removeBat, /Remove-Pumpstation\.ps1/);
assert.match(repairScript, /Assert-AsciiUtf8Launcher/);
assert.match(repairScript, /ReadAllText\(\$configPath/);
assert.match(repairScript, /Get-FileHash[^\n]*SHA256/);
assert.match(repairScript, /Launcher repair completed/);
assert.doesNotMatch(repairScript, /Remove-Item[^\n]*-Recurse/i);
assert.match(repairBat, /Repair-Pumpstation-Launcher\.ps1/);
assert.match(installer, /Assert-AsciiUtf8Launcher \(Join-Path \$PSScriptRoot 'launch-pumpstation\.ps1'\)/);
assert.match(installer, /The installed launcher did not match the verified installer launcher/);
assert.match(installer, /Copy-Item[^\n]*Remove-Pumpstation\.ps1/);
assert.match(installer, /Remove Pumpstation\.lnk/);
assert.match(packager, /'Remove-Pumpstation\.bat'/);
assert.match(packager, /'Repair-Pumpstation-Launcher\.bat'/);
assert.match(packager, /'Repair-Pumpstation-Launcher\.ps1'/);
assert.match(packager, /Pumpstation-Offline-Resources-\$version-Part1\.zip/);
assert.match(packager, /Pumpstation-Offline-Resources-\$version-Part2\.zip/);
assert.match(guide, /نصب کاملاً آفلاین/);
assert.match(guide, /حذف برنامه بدون حذف داده‌ها/);
console.log("PASS | Windows installer | offline bundle and data-preserving Remove utility");
