import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
if (!existsSync(path.join(root, "install-windows.ps1"))) {
  console.log("SKIP | Windows installer integration | root installer files are not present in the app-only update bundle");
  process.exit(0);
}
const installerBytes = await readFile(path.join(root, "install-windows.ps1"));
assert.deepEqual(installerBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), "Windows PowerShell 5.1 installer source must declare UTF-8 with BOM");
const installer = installerBytes.toString("utf8").replace(/^\uFEFF/, "");
const batch = await readFile(path.join(root, "install-windows.bat"), "utf8");
const freshBatch = await readFile(path.join(root, "install-windows-fresh.bat"), "utf8");
const hasSecondaryInstaller = existsSync(path.join(root, "install-windows-secondary.bat"));
const secondaryBatch = hasSecondaryInstaller ? await readFile(path.join(root, "install-windows-secondary.bat"), "utf8") : "";
const launcherBytes = await readFile(path.join(root, "launch-pumpstation.ps1"));
const appLauncherBytes = await readFile(path.join(root, "pumpstation-v1.2/launch-pumpstation.ps1"));
assert.deepEqual(launcherBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), "the installed Windows PowerShell 5.1 launcher must declare UTF-8 with BOM so Persian strings do not become parser errors");
assert.deepEqual(appLauncherBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), "the packaged app launcher must declare UTF-8 with BOM for Windows PowerShell 5.1");
const launcher = launcherBytes.toString("utf8").slice(1);
const appLauncher = appLauncherBytes.toString("utf8").slice(1);
const updaterRunner = await readFile(path.join(root, "pumpstation-v1.2/scripts/update-runner.mjs"), "utf8");
const hasBuilderScripts = existsSync(path.join(root, "package-windows.ps1")) && existsSync(path.join(root, "prepare-offline-vendor.ps1")) && existsSync(path.join(root, "prepare-two-systems.ps1"));
const packager = hasBuilderScripts ? await readFile(path.join(root, "package-windows.ps1"), "utf8") : "";
const offlinePreparer = hasBuilderScripts ? await readFile(path.join(root, "prepare-offline-vendor.ps1"), "utf8") : "";
const twoSystemPreparer = hasBuilderScripts ? await readFile(path.join(root, "prepare-two-systems.ps1"), "utf8") : "";
const installGuide = await readFile(path.join(root, "INSTALL-WINDOWS-FA.md"), "utf8");
const secondaryInstallGuide = hasSecondaryInstaller ? await readFile(path.join(root, "INSTALL-SECONDARY-FA.md"), "utf8") : "";
const appInstallGuide = await readFile(path.join(root, "pumpstation-v1.2/docs/INSTALL-WINDOWS-FA.md"), "utf8");
const appPackage = JSON.parse(await readFile(path.join(root, "pumpstation-v1.2/package.json"), "utf8"));
const appLockText = await readFile(path.join(root, "pumpstation-v1.2/package-lock.json"), "utf8");
const appLock = JSON.parse(appLockText);
const dbIndex = await readFile(path.join(root, "pumpstation-v1.2/src/db/index.ts"), "utf8");
const adminTab = await readFile(path.join(root, "pumpstation-v1.2/src/components/AdminTab.tsx"), "utf8");
const loginPage = await readFile(path.join(root, "pumpstation-v1.2/src/components/Login.tsx"), "utf8");
const styles = await readFile(path.join(root, "pumpstation-v1.2/src/app/globals.css"), "utf8");
const logoPng = await readFile(path.join(root, "pumpstation-v1.2/public/brand/logo-transparent.png"));
const loginPhoto = await readFile(path.join(root, "pumpstation-v1.2/public/images/pump-hall.jpg"));
const authRoute = await readFile(path.join(root, "pumpstation-v1.2/src/app/api/auth/route.ts"), "utf8");
const actionsRoute = await readFile(path.join(root, "pumpstation-v1.2/src/app/api/actions/route.ts"), "utf8");
const roster = await readFile(path.join(root, "pumpstation-v1.2/src/lib/roster.ts"), "utf8");
const rosterSample = JSON.parse(await readFile(path.join(root, "pumpstation-v1.2/data/roster.sample.json"), "utf8"));
const dashboard = await readFile(path.join(root, "pumpstation-v1.2/src/components/Dashboard.tsx"), "utf8");
const appShell = await readFile(path.join(root, "pumpstation-v1.2/src/components/AppShell.tsx"), "utf8");
const assistantRouteExists = existsSync(path.join(root, "pumpstation-v1.2/src/app/api/assistant/route.ts"));
const assistantTabExists = existsSync(path.join(root, "pumpstation-v1.2/src/components/AssistantTab.tsx"));
const localAssistantExists = existsSync(path.join(root, "pumpstation-v1.2/src/lib/local-assistant.ts"));
const motorCard = await readFile(path.join(root, "pumpstation-v1.2/src/components/MotorCard.tsx"), "utf8");
const motorVisual = await readFile(path.join(root, "pumpstation-v1.2/src/components/MotorVisual.tsx"), "utf8");
const chartModal = await readFile(path.join(root, "pumpstation-v1.2/src/components/ChartModal.tsx"), "utf8");
const domain = await readFile(path.join(root, "pumpstation-v1.2/src/lib/domain.ts"), "utf8");
const codeMap = await readFile(path.join(root, "pumpstation-v1.2/CODE-MAP_FA.md"), "utf8");

assert.equal(appPackage.scripts.build, "next build --webpack", "production Windows builds must avoid the broken Turbopack external-PGlite resolution");
assert.match(dbIndex, /new PGlite\(buildPhase \? undefined : dataDir/,
  "Next build must use an in-memory PGlite instance and leave the real data directory for the migration process");
assert.match(installer, /function Get-DependencyFingerprint/);
assert.ok(appLock.packages?.[""]?.version, "the npm lockfile root package is stored at packages[\"\"]");
const fingerprintStart = installer.indexOf("function Get-DependencyFingerprint");
const fingerprintEnd = installer.indexOf("\nfunction Test-InstalledDependencies", fingerprintStart);
const fingerprintFunction = installer.slice(fingerprintStart, fingerprintEnd);
const executableFingerprintFunction = fingerprintFunction.replace(/^\s*#.*$/gm, "");
assert.doesNotMatch(executableFingerprintFunction, /PSObject|ConvertFrom-Json|ConvertTo-Json/,
  "dependency fingerprinting must not deserialize the empty packages[\"\"] key in Windows PowerShell 5.1");
assert.match(fingerprintFunction, /topVersionRegex = \[regex\]::new/);
assert.match(fingerprintFunction, /rootVersionRegex = \[regex\]::new/);
const packageMarker = appLockText.indexOf('"packages"');
assert.ok(packageMarker > 0, "package-lock.json must contain its packages section");
function normalizeLockVersions(text) {
  const marker = text.indexOf('"packages"');
  let header = text.slice(0, marker);
  let packages = text.slice(marker);
  header = header.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, (_match, prefix, suffix) => `${prefix}${suffix}`);
  packages = packages.replace(/("packages"\s*:\s*\{\s*""\s*:\s*\{.*?"version"\s*:\s*")[^"]*(")/s,
    (_match, prefix, suffix) => `${prefix}${suffix}`);
  return header + packages;
}
const changedAppVersionLock = appLockText
  .replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, (_match, prefix, suffix) => `${prefix}9.9.9${suffix}`)
  .replace(/("packages"\s*:\s*\{\s*""\s*:\s*\{.*?"version"\s*:\s*")[^"]*(")/s,
    (_match, prefix, suffix) => `${prefix}9.9.9${suffix}`);
assert.equal(normalizeLockVersions(appLockText), normalizeLockVersions(changedAppVersionLock),
  "changing only the app version must not invalidate the dependency fingerprint");
assert.match(installer, /function Get-AvailableFreshSibling/);
assert.match(installer, /A new empty data store was requested/);
assert.match(installer, /existingDataEntries\.Count -gt 0 -or \$existingInstallEntries\.Count -gt 0/);
assert.match(installer, /Existing installation or data detected[\s\S]*?No existing data was migrated/);
const unsafeExistingDataGate = installer.indexOf("if ($previousConfig -or $existingDataEntries.Count -gt 0 -or $existingInstallEntries.Count -gt 0)");
const installerDirectoryCreation = installer.indexOf("foreach ($directory in @($dataRoot");
assert.ok(unsafeExistingDataGate >= 0 && installerDirectoryCreation > unsafeExistingDataGate,
  "the installer must block existing application/data before it creates or modifies persistent paths");
const offlinePrerequisiteCheck = installer.indexOf("if (-not $onlineAvailable -and -not $offlineAvailable");
const offlineFilePicker = installer.indexOf("Get-OfflineVendorDirectory (Join-Path $PSScriptRoot");
assert.ok(offlineFilePicker > unsafeExistingDataGate && installerDirectoryCreation > offlineFilePicker,
  "offline resources must be selected and verified before persistent installation or data folders are created");
assert.ok(offlinePrerequisiteCheck > unsafeExistingDataGate && installerDirectoryCreation > offlinePrerequisiteCheck,
  "offline/online dependency preflight must finish before persistent folders are created, so a missing cache can be retried safely");
assert.match(installer, /reportFilesDir = Join-Path \$dataRoot 'گزارش‌ها'/);
assert.match(installer, /function Get-InstallRoot/);
assert.match(installer, /function Test-InstalledDependencies/);
assert.match(installer, /Matching dependencies are already present; npm install\/download skipped/);
assert.match(installer, /Pumpstation-Offline-Resources-\$appVersion-Part1\.zip/);
assert.match(installer, /Pumpstation-Offline-Resources-\$appVersion-Part2\.zip/);
assert.equal(appInstallGuide, installGuide, "the complete Persian installation guide must be present in the app package and beside the Windows installer");
assert.ok(installGuide.includes("node-win-x64-22.22.2.tgz") && installGuide.includes("npm-cache/"), "the offline companion contents must be listed in the installation guide");
assert.equal(assistantRouteExists, false, "smart-assistant API route must be fully removed (1.4.58)");
assert.equal(assistantTabExists, false, "smart-assistant tab component must be fully removed (1.4.58)");
assert.equal(localAssistantExists, false, "local Ollama assistant library must be fully removed (1.4.58)");
assert.doesNotMatch(installer, /Setup-AssistantModel|PUMPSTATION_AI_MODEL/i, "fresh installer must not reference the removed smart assistant");
assert.doesNotMatch(launcher, /PUMPSTATION_AI_MODEL|ollama/i, "launcher must not start or reference Ollama after 1.4.58");
assert.doesNotMatch(appShell, /AssistantTab|"assistant"|دستیار هوشمند/, "app shell must not register a smart-assistant tab");
assert.doesNotMatch(installer, /\bRead-Host\b/i, "installer must not prompt for interactive input");
assert.doesNotMatch(adminTab, /nodeRole === "primary" && <>[\s\S]*?<BackupInspection/, "the secondary admin UI keeps the same local backup/restore features as the primary");
assert.match(installer, /function Get-OfflineVendorDirectory/);
assert.match(installer, /OpenFileDialog/);
assert.match(installer, /\.sha256 sidecar/);
assert.match(installer, /ZipFile\]::ExtractToDirectory/);
for (let step = 1; step <= 10; step += 1) {
  assert.ok(installer.includes(`STEP ${step}/10`), `installer should report step ${step}/10`);
}
assert.match(installer, /\[regex\]::Replace\(\[string\]\$item, '\[\^\\x00-\\x7F\]', '\?'\)/);
assert.match(installer, /INSTALLATION COMPLETE/);
assert.match(installer, /param\(\[switch\]\$FreshData(?:,\s*\[switch\]\$Secondary,\s*\[string\]\$PrimaryUrl = ''?)?\)/);
assert.match(installer, /Pumpstation-Fresh-\$appVersion/);
assert.match(installer, /Get-AvailableFreshSibling/);
assert.match(installer, /freshDataSourceRoot/);
assert.match(installer, /stateDir = \$paths\.stateDir/);
assert.match(freshBatch, /install-windows\.ps1" -FreshData/);
assert.match(freshBatch, /Existing application data was not intentionally removed or migrated|Existing operational data will not be deleted or changed/);
assert.match(freshBatch, /FRESH INSTALLATION COMPLETE/);
assert.match(freshBatch, /Previous uncollected PowerShell error output/);
if (hasSecondaryInstaller) {
  assert.match(secondaryBatch, /install-windows\.ps1" -FreshData -Secondary/);
  assert.match(secondaryBatch, /select the matching offline resources ZIP when prompted/i);
  assert.match(secondaryBatch, /Local entries stay on this PC while offline/i);
  assert.match(secondaryBatch, /Secure HTTPS pairing is needed only when you are ready to synchronize/i);
  assert.ok(secondaryInstallGuide.includes("Pumpstation-Windows-Secondary-1.4.47.zip") && secondaryInstallGuide.includes("Part1.zip") && secondaryInstallGuide.includes("Part2.zip") && secondaryInstallGuide.includes("دوبار کلیک"), "secondary guide explains the app plus existing split offline kit workflow");
  assert.match(installer, /if \(\$Secondary -and -not \$offlineAvailable\)[\s\S]*?requires complete, matching offline resources/,
    "secondary installation must stop before persistent changes unless matching offline resources are verified");
  assert.match(installer, /if \(\$Secondary\) \{\s*\$installMode = 'offline'/,
    "secondary installation must actually use the verified offline resources even when internet is available");
  assert.ok(secondaryInstallGuide.includes("گواهی مورد اعتماد Windows") && secondaryInstallGuide.includes("پورت برنامه را مستقیم به اینترنت باز نکنید"), "secondary guide keeps network/TLS safety instructions");
}
assert.match(installer, /function Test-OfflineResourceManifest[\s\S]*?688f03f1caec91341b3a8bb28ff7dc9a65ee5ee39b0893b6b715becbe5d51e8e[\s\S]*?51a3436049dc25ae0356f931211be9d0b0105ddbb0d00415db6095c18b3d0231/,
  "the already-downloaded 1.4.34 offline kit is accepted only when normalized dependency fingerprint is unchanged");
assert.match(installer, /nodeRole = if \(\$Secondary\)/);
assert.match(installer, /primaryUrl = if \(\$Secondary\)/);
assert.match(installer, /private IPv4 HTTPS origin only/);
if (hasSecondaryInstaller) {
  assert.match(secondaryBatch, /set "PUMPSTATION_PRIMARY_URL=https:\/\/192\.168\.20\.5"/);
  assert.match(secondaryBatch, /primary-url\.txt/);
  assert.match(secondaryBatch, /-PrimaryUrl "%PUMPSTATION_PRIMARY_URL%"/);
}
assert.match(launcher, /PUMPSTATION_NODE_ROLE = if \(\$config\.nodeRole -eq 'secondary'\)/);
assert.match(launcher, /PUMPSTATION_PRIMARY_URL = if \(\$config\.nodeRole -eq 'secondary'\)/);
const lanHttpsScriptBytes = await readFile(path.join(root, "Enable-LAN-HTTPS.ps1"));
assert.deepEqual(lanHttpsScriptBytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), "Enable-LAN-HTTPS.ps1 must declare UTF-8 BOM");
const lanHttpsScript = lanHttpsScriptBytes.toString("utf8");
assert.match(lanHttpsScript, /SetupSystem1/);
assert.match(lanHttpsScript, /TrustSystem2/);
assert.match(lanHttpsScript, /pumpstation-system1-lan\.cer/);
assert.ok(existsSync(path.join(root, "Enable-LAN-HTTPS.bat")));
if (hasBuilderScripts) {
  assert.match(packager, /'Enable-LAN-HTTPS\.bat'/);
  assert.match(packager, /'Enable-LAN-HTTPS\.ps1'/);
}
assert.match(batch, /Previous uncollected PowerShell error output/);
assert.doesNotMatch(batch, /del \/q "%PUMPSTATION_ERROR_LOG%"/i,
  "rerunning the installer must not delete the previous diagnostic report");
assert.doesNotMatch(freshBatch, /del \/q "%PUMPSTATION_ERROR_LOG%"/i,
  "rerunning fresh-data setup must not delete the previous diagnostic report");
assert.match(installer, /AppendAllText\(\$InstallerErrorLog/);
assert.match(installer, /Script stack: \{0\}/);
assert.match(installer, /Automatic rollback was not attempted/);
assert.match(installer, /AppendAllText\(\$InstallerErrorLog/);
assert.match(installer, /existingDataEntries = @\(Get-ChildItem -LiteralPath \$dataRoot/);
assert.match(installer, /if \(\$previousConfig -or \$existingDataEntries\.Count -gt 0/,
  "the current installer blocks all unverified in-place upgrades rather than attempting a database restore");
assert.match(installer, /Get-CimInstance Win32_Process/);
assert.match(installer, /CommandLine\.IndexOf\(\$AppDir/);
assert.match(installer, /CommandLine -match '\(\?i\)scripts\[/);
assert.doesNotMatch(installer, /Get-NetTCPConnection|Stop-Process\s+-Name\s+node/i, "server shutdown must not target arbitrary processes by port or name");
assert.match(installer, /Automatic database restore skipped/);
assert.match(installer, /Automatic application rollback skipped/);
assert.match(installer, /Keep the database, application folders, configuration and backups intact/);
assert.match(installer, /Data drive selected automatically/);
assert.match(installer, /function New-DefaultPin\(\[string\]\$Key\)/);
assert.match(installer, /A = '8926'; B = '8185'; C = '9766'; admin = '5597'/);
assert.match(installer, /Shift A 8926, Shift B 8185, Shift C 9766, Administrator 5597/);
assert.doesNotMatch(installer, /New-RandomPin|BitConverter\]::ToUInt32\(\$bytes|1234/);
assert.match(adminTab, /maxLength=\{4\}/);
assert.match(adminTab, /slice\(0, 4\)/);
assert.match(adminTab, /\.length !== 4/);
assert.match(adminTab, /یک PIN مستقل چهاررقمی تعیین کنید/);
assert.ok(loginPage.includes('src="/brand/logo-transparent.png"'));
assert.ok(loginPage.includes("طراح برنامه: محسن نقی‌پور"));
assert.doesNotMatch(loginPage, /ORG_NAME.*گزارش‌ها/);
assert.match(styles, /\.hero-logo\s*\{[\s\S]*?filter: drop-shadow/);
assert.match(styles, /\.designer-credit\s*\{/);
assert.deepEqual([...logoPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
assert.ok(loginPhoto.length > 100_000, "login background must use the supplied high-resolution pump-station image");
assert.ok(authRoute.includes("!/^\\d{4}$/.test(pin)"));
assert.ok(actionsRoute.includes("!/^\\d{4}$/.test(pin)"));
assert.ok(roster.includes("if (!/^\\d{4}$/.test(pin))"));
const expectedShiftMembers = {
  A: ["سعید شریفی", "یزدان صفری"],
  B: ["جواد کاظمی", "حسین طیبانی"],
  C: ["محسن نقی پور", "یوسف نادری"],
};
for (const [key, members] of Object.entries(expectedShiftMembers)) {
  assert.deepEqual(rosterSample.roster.find((entry) => entry.key === key)?.members, members, `sample roster shift ${key} uses the requested operators`);
  const definition = installer.match(new RegExp(`key = '${key}'; label = 'شیفت ${key}'; role = 'operator'; members = @\\(([^)]*)\\)`));
  assert.ok(definition, `fresh installer defines shift ${key}`);
  assert.deepEqual([...definition[1].matchAll(/'([^']+)'/g)].map((match) => match[1]), members, `fresh installer shift ${key} uses the requested operators`);
}
assert.match(installer, /PUMPSTATION_SKIP_BROWSER = '1'/);
const npmCiCommands = installer.split(/\r?\n/).filter((line) => line.includes("$npmCiArguments = @($npmCli, 'ci'"));
assert.equal(npmCiCommands.length, 3, "online, offline, and fallback dependency installs should all be tested");
assert.ok(npmCiCommands.every((line) => line.includes("'--include=dev'")), "Next build tooling is in devDependencies and must be installed even when NODE_ENV=production");
assert.match(installer, /Verifying first-run database setup/);
assert.match(installer, /api\/auth/);
const seedCheck = installer.indexOf("Verifying first-run database setup");
const rosterDelete = installer.indexOf("Remove-Item -LiteralPath $paths.rosterFile", seedCheck);
const browserOpen = installer.indexOf("Start-Process $applicationUrl", seedCheck);
assert.ok(seedCheck >= 0 && rosterDelete > seedCheck && browserOpen > rosterDelete, "seed verification and PIN cleanup must finish before opening the browser");
assert.match(installer, /Existing data location preserved/);
assert.match(installer, /Existing database files were found without an installer marker; saved PINs will not be replaced/);
assert.match(installer, /if \(\$databaseHasFiles -and -not \(Test-Path -LiteralPath \$rosterMarker\) -and -not \(Test-Path -LiteralPath \$paths\.rosterFile\) -and -not \$FreshData\)/, "a fresh-data install must create its temporary local roster even when migration files already exist, without changing a pre-existing operational install");
assert.equal(/\bRead-Host\b/i.test(launcher), true, "launch errors can wait for the user in a visible console");
assert.match(launcher, /\[regex\]::Replace\(\[string\]\$item, '\[\^\\x00-\\x7F\]', '\?'\)/);
assert.match(launcher, /PUMPSTATION_SKIP_BROWSER -eq '1'/);
assert.match(launcher, /PUMPSTATION_UPDATE_STOP_TOKEN -ErrorAction SilentlyContinue/,
  "the single-use updater token must not be inherited by the restarted server");
assert.match(launcher, /updateLaunch[\s\S]*skipBrowser[\s\S]*PUMPSTATION_UPDATE_STOP_TOKEN/,
  "an updater-launched server must skip opening a second browser window and clear the hand-off token before startup");
assert.match(updaterRunner, /configuredPort\(\)[\s\S]*preferred \+ index \+ 1/,
  "health-check must follow the installer's bounded fallback-port selection instead of probing only stale PORT");
assert.equal(launcher, appLauncher, "the bundled and root launchers must stay in sync");
assert.match(batch, /INSTALLATION COMPLETE/);
assert.match(batch, /set \/p "PUMPSTATION_WAIT="/);
assert.match(batch, /Diagnostic log:/);
if (hasBuilderScripts) {
  assert.match(packager, /Creating an online installer/);
  assert.match(packager, /Pumpstation-Windows-\$version\.zip/);
  assert.match(packager, /Pumpstation-Windows-Secondary-\$version\.zip/);
  assert.match(packager, /Pumpstation-Offline-Resources-\$version\.zip/);
  assert.match(packager, /single-file offline resources bundle/);
  assert.match(packager, /offlineSecondaryStage[\s\S]*?offlineSecondaryVendor[\s\S]*?Compress-Archive/,
    "when the matching offline cache exists, a self-contained secondary ZIP must contain offline-vendor");
  assert.match(packager, /Pumpstation-Offline-Resources-\$version-Part1\.zip/);
  assert.match(packager, /Pumpstation-Offline-Resources-\$version-Part2\.zip/);
  assert.match(packager, /OFFLINE RESOURCE PART READY/);
  assert.match(packager, /offline-vendor/);
  assert.match(packager, /'install-windows-fresh\.bat'/);
  assert.match(offlinePreparer, /node-win-x64/);
  assert.match(offlinePreparer, /npm-cli\.js/);
  assert.match(offlinePreparer, /& \$nodeExe \$npmCli @batchArguments/,
    "offline cache creation must bootstrap its own pinned npm rather than require npm installed on the prep PC");
  assert.match(offlinePreparer, /Get-Sha512Integrity/);
  assert.match(twoSystemPreparer, /prepare-offline-vendor\.ps1[\s\S]*package-windows\.ps1/);
  assert.match(twoSystemPreparer, /Pumpstation-Windows-\$version\.zip/);
  assert.match(twoSystemPreparer, /Pumpstation-Windows-Secondary-Offline-\$version\.zip/);
  assert.match(twoSystemPreparer, /01-Primary-Online/);
  assert.match(twoSystemPreparer, /02-Secondary-Offline/);
  assert.match(packager, /\$downloadDir = Join-Path \$root 'downloads'/);
  assert.match(packager, /Join-Path \$downloadDir/);
  assert.match(packager, /'\.data'/);
  assert.match(packager, /'\*\.local\.json'/);
  assert.doesNotMatch(packager, /reset-pins/);
}
assert.equal(existsSync(path.join(root, "reset-pins.bat")), false);
assert.equal(existsSync(path.join(root, "reset-pins.ps1")), false);
assert.equal(existsSync(path.join(root, "pumpstation-v1.2/scripts/reset-admin-pin.mjs")), false);
assert.ok(styles.includes('url("/images/pump-hall.jpg")'));
assert.ok(dashboard.includes('title="پمپ‌های اصلی P-01 تا P-08"'), "dashboard equipment group must use pump identifiers");
assert.ok(dashboard.includes("{m.pumpTag}"), "dashboard status summaries must display P-xx identifiers");
assert.ok(motorCard.includes("{m.pumpTag}"), "pump card heading must display the P-xx identifier");
assert.ok(chartModal.includes("{m.pumpTag}</option>"), "dashboard chart selector must display P-xx while keeping the internal M-xx value");
assert.ok(domain.includes('export const MOTOR_BRAND = "Siemens"'));
assert.ok(
  (motorVisual.includes("{MOTOR_POWER_KW}KW") || motorVisual.includes("{MOTOR_POWER_KW}kW")) &&
    (motorVisual.includes("{MOTOR_BRAND}") || motorVisual.includes("brandLabel")),
  "motor nameplate must show power and Siemens branding",
);
assert.ok(codeMap.includes("src/components/Dashboard.tsx") && codeMap.includes("src/components/MotorVisual.tsx"), "the source map must point to the dashboard and equipment drawing");
assert.ok(codeMap.includes("داخل برنامه، API، دیتابیس و سابقهٔ گزارش‌ها شناسهٔ موتور"), "the code map must document preserved internal M tags");

console.log("PASS | Windows/login/equipment | fresh PINs, Siemens 1800KW nameplate, pump IDs on dashboard and source map");
