// Static regression checks only. These do not execute PowerShell or prove safety on Windows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const installer = readFileSync(fileURLToPath(new URL('../../install-windows.ps1', import.meta.url)), 'utf8');
const gate = installer.indexOf('# Safety gate:');
const passed = installer.indexOf('$safetyGatePassed = $true', gate);
const mutation = installer.indexOf('foreach ($directory in @($dataRoot', gate);
assert.ok(gate > 0 && gate < passed && passed < mutation, 'gate must precede data directory creation');
const guard = installer.slice(gate, passed);
assert.match(guard, /\$previousConfig -or \$existingDataEntries\.Count -gt 0 -or \$existingInstallEntries\.Count -gt 0/);
assert.match(guard, /Get-ChildItem -LiteralPath \$dataRoot -Force -ErrorAction Stop/);
assert.match(guard, /Get-ChildItem -LiteralPath \$installRoot -Force -ErrorAction Stop/);
assert.match(guard, /in-place upgrade is blocked/);
const catchStart = installer.lastIndexOf('\n} catch {\n  $caught = $_');
assert.ok(catchStart > passed);
const failure = installer.slice(catchStart);
assert.doesNotMatch(failure, /Remove-Item|Rename-Item|Stop-PumpstationServer|Copy-Item -LiteralPath \$databaseBackupPath/);
assert.match(failure, /\$safetyGatePassed -and \$paths -and \$paths\.logDir/);
console.log('PASS | legacy installer static safety gate and non-destructive catch (not a Windows execution test)');
