# Pumpstation legacy (portable/folder) updater v1.4.58 - for System 2.
# System 2 has NO standard install.json installation, so update-windows.bat
# cannot work there. This updater finds the existing folder install (app
# folder with package.json + .data/database), backs up its data, stages and
# builds the new version beside it, migrates the real database on drive D:,
# swaps the app files (keeping .data/data/backups/node_modules), and
# relaunches the server the same way it was running.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$script:TargetVersion = '1.4.58'
$script:Stamp = Get-Date -Format 'yyyyMMddHHmmss'
$script:TempRoot = $env:TEMP
if ([string]::IsNullOrWhiteSpace($script:TempRoot)) { $script:TempRoot = [IO.Path]::GetTempPath() }
$script:StageDir = Join-Path $script:TempRoot ('Pumpstation-System2-Stage-' + $script:Stamp)
$script:LogFile = Join-Path $script:TempRoot 'Pumpstation-system2-update.log'
$script:Candidates = @()
$script:AppRoot = ''
$script:DbRoot = ''
$script:PgliteDir = ''
$script:ServeArgs = 'start --host lan'
$script:AppStopped = $false
$script:Launched = $false
$script:TranscriptStarted = $false

function Write-Title([string]$Text) {
  Write-Host ''
  Write-Host ('=' * 72) -ForegroundColor DarkCyan
  Write-Host $Text -ForegroundColor Cyan
  Write-Host ('=' * 72) -ForegroundColor DarkCyan
}

function Invoke-Checked([string]$Exe, [string[]]$ArgList, [string]$WorkDir, [string]$Description) {
  Write-Host $Description -ForegroundColor Cyan
  Push-Location $WorkDir
  try {
    & $Exe @ArgList
    if ($LASTEXITCODE -ne 0) { throw "$Description failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

function Copy-DirChecked([string]$Src, [string]$Dst, [string[]]$ExtraArgs) {
  $robocopyArgs = @($Src, $Dst, '/E', '/R:2', '/W:1', '/NFL', '/NDL', '/NP')
  if ($ExtraArgs) { $robocopyArgs += $ExtraArgs }
  & robocopy.exe @robocopyArgs | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copy failed: $Src -> $Dst (robocopy exit $LASTEXITCODE)" }
}

function Test-PsAppRoot([string]$Path) {
  try {
    if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
    $pkg = Join-Path $Path 'package.json'
    if (-not (Test-Path -LiteralPath $pkg -PathType Leaf)) { return $false }
    if (-not (Test-Path -LiteralPath (Join-Path $Path 'scripts\serve.mjs') -PathType Leaf)) { return $false }
    $content = [IO.File]::ReadAllText($pkg)
    if ($content -notmatch 'pumpstation-monitoring') { return $false }
    $hasData = Test-Path -LiteralPath (Join-Path $Path '.data') -PathType Container
    $hasModules = Test-Path -LiteralPath (Join-Path $Path 'node_modules') -PathType Container
    if (-not $hasData -and -not $hasModules) { return $false }
    return $true
  } catch { return $false }
}

function Add-Candidate([string]$Path) {
  try {
    if ([string]::IsNullOrWhiteSpace($Path)) { return }
    $full = [IO.Path]::GetFullPath($Path)
    if ($script:Candidates -contains $full) { return }
    if (Test-PsAppRoot $full) { $script:Candidates += $full }
  } catch { }
}

function Find-NodeExe([string]$AppRoot) {
  $candidates = @()
  try {
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { $candidates += [string]$cmd.Source }
  } catch { }
  if ($AppRoot) { $candidates += (Join-Path $AppRoot 'runtime\node.exe') }
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe') }
  $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
  if ($pf86) { $candidates += (Join-Path $pf86 'nodejs\node.exe') }
  try { $candidates += (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\nodejs\node.exe') } catch { }
  foreach ($candidate in $candidates) {
    try {
      if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) { return [IO.Path]::GetFullPath($candidate) }
    } catch { }
  }
  return ''
}

function Find-NpmCli([string]$NodePath) {
  try {
    if ($NodePath) {
      $nodeDir = Split-Path -Parent $NodePath
      $bundled = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
      if (Test-Path -LiteralPath $bundled -PathType Leaf) { return $bundled }
    }
  } catch { }
  try {
    $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { return [string]$cmd.Source }
  } catch { }
  return ''
}

function Stop-PumpstationProcesses([string]$AppRoot) {
  $killedAny = $false
  try {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object { ([string]$_.CommandLine) -like ('*' + $AppRoot + '*') })
    foreach ($pr in $procs) {
      try {
        Write-Host ("Stopping Pumpstation process PID {0}" -f $pr.ProcessId) -ForegroundColor Yellow
        & taskkill.exe /PID ([string]$pr.ProcessId) /T /F | Out-Null
        $killedAny = $true
      } catch { }
    }
  } catch { }
  try {
    $conns = @(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)
    foreach ($conn in $conns) {
      try {
        Write-Host ("Stopping process listening on port 3000 (PID {0})" -f $conn.OwningProcess) -ForegroundColor Yellow
        & taskkill.exe /PID ([string]$conn.OwningProcess) /T /F | Out-Null
        $killedAny = $true
      } catch { }
    }
  } catch { }
  if ($killedAny) {
    $script:AppStopped = $true
    Start-Sleep -Seconds 3
  }
}

function Start-PumpstationApp([string]$AppRoot, [string]$NodePath, [string]$PgliteDir) {
  $env:PGLITE_DATA_DIR = $PgliteDir
  $env:PORT = '3000'
  $env:NODE_ENV = 'production'
  $env:DATABASE_URL = ''
  $env:NEXT_TELEMETRY_DISABLED = '1'
  $servePath = Join-Path $AppRoot 'scripts\serve.mjs'
  $argString = '"' + $servePath + '" ' + $script:ServeArgs
  Write-Host ("Launching: node {0}" -f $argString) -ForegroundColor Cyan
  Start-Process -FilePath $NodePath -ArgumentList $argString -WorkingDirectory $AppRoot | Out-Null
  $script:Launched = $true
}

try {
  try {
    Start-Transcript -Path $script:LogFile -Force | Out-Null
    $script:TranscriptStarted = $true
  } catch { }

  Write-Host 'Pumpstation System 2 (legacy folder) updater v1.4.58' -ForegroundColor Green
  Write-Host 'Finds your existing app folder on this computer, backs up its data (.data), updates, migrates, and relaunches.'

  Write-Title 'STEP 1/6 - Find existing Pumpstation folder install'
  $payloadDir = Join-Path $PSScriptRoot 'pumpstation-v1.2'
  if (-not (Test-Path -LiteralPath (Join-Path $payloadDir 'package.json') -PathType Leaf)) {
    throw 'Update payload folder (pumpstation-v1.2) was not found next to this script. Extract the ZIP fully first, then run update-system2.bat from the extracted folder.'
  }

  # 1) Explicit environment overrides
  Add-Candidate $env:PUMPSTATION_HOME
  Add-Candidate $env:PUMPSTATION_APP_DIR

  # 2) Currently running Pumpstation server process (most reliable)
  try {
    $running = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue)
    foreach ($pr in $running) {
      $cmdLine = [string]$pr.CommandLine
      if ($cmdLine -match 'serve\.mjs') {
        $m = [regex]::Match($cmdLine, '"([^"]*\\scripts\\serve\.mjs)"')
        if (-not $m.Success) { $m = [regex]::Match($cmdLine, '(\S*\\scripts\\serve\.mjs)') }
        if ($m.Success) {
          $servePathFound = $m.Groups[1].Value
          $appCandidate = Split-Path -Parent (Split-Path -Parent $servePathFound)
          Add-Candidate $appCandidate
        }
        $tail = $cmdLine.Substring($cmdLine.IndexOf('serve.mjs') + 9).Trim()
        if ($tail.StartsWith('"')) { $tail = $tail.Substring(1).Trim() }
        if ($tail -match '^(start|dev)\b') { $script:ServeArgs = $tail }
      }
    }
  } catch { }

  # 3) Folders near this extracted updater (parent / siblings / ancestors)
  try {
    $cursor = $PSScriptRoot
    for ($level = 0; $level -lt 4; $level++) {
      $cursor = Split-Path -Parent $cursor
      if ([string]::IsNullOrWhiteSpace($cursor)) { break }
      Add-Candidate $cursor
      try {
        foreach ($child in @(Get-ChildItem -LiteralPath $cursor -Directory -ErrorAction SilentlyContinue)) {
          Add-Candidate $child.FullName
        }
      } catch { }
    }
  } catch { }

  # 4) Bounded search for .data folders on fixed drives (D: first)
  if ($script:Candidates.Count -eq 0) {
    $driveNames = @()
    try { $driveNames = @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object { $_.Name }) } catch { }
    $orderedDrives = @()
    foreach ($preferred in @('D:\', 'C:\', 'E:\')) { if ($driveNames -contains $preferred) { $orderedDrives += $preferred } }
    foreach ($driveName in $driveNames) { if ($orderedDrives -notcontains $driveName) { $orderedDrives += $driveName } }
    foreach ($driveRoot in $orderedDrives) {
      try {
        $dataDirs = @(Get-ChildItem -LiteralPath $driveRoot -Directory -Recurse -Depth 4 -Filter '.data' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notlike '*\node_modules\*' })
        foreach ($dataDir in $dataDirs) {
          if ($dataDir.Parent) { Add-Candidate $dataDir.Parent.FullName }
        }
      } catch { }
      if ($script:Candidates.Count -gt 0) { break }
    }
  }

  if ($script:Candidates.Count -eq 0) {
    throw 'Existing Pumpstation folder install was not found (looked in environment overrides, the running server process, folders near this updater, and .data folders on fixed drives up to depth 4). If you know the app folder, run:  set PUMPSTATION_APP_DIR=<app folder>  then run update-system2.bat again. Or send a screenshot of the D:\PUMPSTATION folder contents.'
  }

  $script:AppRoot = [string]$script:Candidates[0]
  if ($script:Candidates.Count -gt 1) {
    Write-Host 'Multiple Pumpstation folders were found; using the first:' -ForegroundColor Yellow
    foreach ($candidate in $script:Candidates) { Write-Host ("  - {0}" -f $candidate) -ForegroundColor Yellow }
  }

  # Guard: a standard install.json layout must use update-windows.bat instead.
  try {
    $parentDir = Split-Path -Parent $script:AppRoot
    if ($parentDir -and (Test-Path -LiteralPath (Join-Path $parentDir 'config\install.json') -PathType Leaf)) {
      throw 'A standard installation (config\install.json) was detected next to this app folder. Use update-windows.bat for that layout instead; this legacy updater was cancelled without changes.'
    }
    if (Test-Path -LiteralPath (Join-Path $script:AppRoot 'config\install.json') -PathType Leaf) {
      throw 'A standard installation (config\install.json) was detected in this app folder. Use update-windows.bat for that layout instead; this legacy updater was cancelled without changes.'
    }
  } catch {
    if ($_.Exception.Message -like '*standard installation*') { throw }
  }

  $currentVersion = 'unknown'
  try { $currentVersion = [string]((Get-Content -LiteralPath (Join-Path $script:AppRoot 'package.json') -Raw | ConvertFrom-Json).version) } catch { }

  if (-not [string]::IsNullOrWhiteSpace($env:PUMPSTATION_DATA_ROOT)) {
    $script:DbRoot = [IO.Path]::GetFullPath($env:PUMPSTATION_DATA_ROOT)
  } else {
    $script:DbRoot = Join-Path $script:AppRoot '.data'
  }
  $script:PgliteDir = Join-Path $script:DbRoot 'pglite'

  Write-Host ("Existing app folder : {0}" -f $script:AppRoot) -ForegroundColor Green
  Write-Host ("Database folder     : {0}" -f $script:PgliteDir) -ForegroundColor Green
  Write-Host ("Current version     : {0}  ->  Target: {1}" -f $currentVersion, $script:TargetVersion) -ForegroundColor Green
  Write-Host ("Server relaunch args: {0}" -f $script:ServeArgs) -ForegroundColor Green

  if (-not [Console]::IsInputRedirected) {
    $answer = Read-Host 'Type YES to update this folder (anything else cancels without changes)'
    if ($answer.Trim() -ine 'YES') { throw 'Cancelled by user. No files were changed.' }
  }

  Write-Title 'STEP 2/6 - Stage and build new version (live app untouched)'
  New-Item -ItemType Directory -Path $script:StageDir -Force | Out-Null
  Copy-DirChecked $payloadDir $script:StageDir @()

  $nodePath = Find-NodeExe $script:AppRoot
  if ([string]::IsNullOrWhiteSpace($nodePath)) {
    throw 'Node.js was not found (looked in PATH, app runtime folder, and Program Files). The running app needs Node.js; please install/keep Node.js 20+ and run again. No app files were changed.'
  }
  Write-Host ("Node: {0}" -f $nodePath) -ForegroundColor Green

  $existingModules = Join-Path $script:AppRoot 'node_modules\next\package.json'
  $stageModules = Join-Path $script:StageDir 'node_modules'
  if (Test-Path -LiteralPath $existingModules -PathType Leaf) {
    Write-Host 'Reusing existing node_modules from the app folder (dependencies unchanged in 1.4.58, fully offline)...' -ForegroundColor Cyan
    Copy-DirChecked (Join-Path $script:AppRoot 'node_modules') $stageModules @()
  } else {
    $npmCli = Find-NpmCli $nodePath
    if ([string]::IsNullOrWhiteSpace($npmCli)) { throw 'node_modules is missing and npm was not found next to Node.js. No app files were changed.' }
    $npmCacheDir = Join-Path $script:StageDir '.npm-cache'
    New-Item -ItemType Directory -Path $npmCacheDir -Force | Out-Null
    $installed = $false
    foreach ($mode in @('offline', 'prefer-offline', 'online')) {
      try {
        if ($mode -eq 'offline') {
          Invoke-Checked $nodePath @($npmCli, 'ci', '--include=dev', '--offline', '--no-audit', '--no-fund', '--cache', $npmCacheDir) $script:StageDir 'Installing locked dependencies from local npm cache...'
        } elseif ($mode -eq 'prefer-offline') {
          Invoke-Checked $nodePath @($npmCli, 'ci', '--include=dev', '--prefer-offline', '--no-audit', '--no-fund', '--cache', $npmCacheDir) $script:StageDir 'Installing locked dependencies (prefer cache)...'
        } else {
          Invoke-Checked $nodePath @($npmCli, 'ci', '--include=dev', '--no-audit', '--no-fund', '--cache', $npmCacheDir) $script:StageDir 'Downloading locked dependencies...'
        }
        $installed = $true
        break
      } catch {
        Write-Host ("npm ci ({0}) failed; trying next option..." -f $mode) -ForegroundColor Yellow
      }
    }
    if (-not $installed) { throw 'Dependency installation failed in stage folder. No app files were changed.' }
  }

  $env:NEXT_TELEMETRY_DISABLED = '1'
  $nextBin = Join-Path $script:StageDir 'node_modules\next\dist\bin\next'
  Invoke-Checked $nodePath @($nextBin, 'build', '--webpack') $script:StageDir 'Building production application (next build --webpack)...'
  if (-not (Test-Path -LiteralPath (Join-Path $script:StageDir '.next\BUILD_ID') -PathType Leaf)) {
    throw 'Production build did not produce .next\BUILD_ID. No app files were changed.'
  }
  Write-Host 'Stage build OK.' -ForegroundColor Green

  Write-Title 'STEP 3/6 - Stop app and back up data'
  Stop-PumpstationProcesses $script:AppRoot

  $backupRoot = Join-Path $script:AppRoot 'backups'
  $backupDir = Join-Path $backupRoot ('system2-update-' + $script:Stamp)
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $backupSources = @($script:DbRoot, (Join-Path $script:AppRoot '.data'), (Join-Path $script:AppRoot 'data'), (Join-Path $script:AppRoot 'backups'))
  $seenSources = @()
  foreach ($srcPath in $backupSources) {
    try {
      $fullSrc = [IO.Path]::GetFullPath($srcPath)
      if ($seenSources -contains $fullSrc) { continue }
      $seenSources += $fullSrc
      if ($fullSrc -eq [IO.Path]::GetFullPath($backupRoot)) { continue }
      if (Test-Path -LiteralPath $fullSrc -PathType Container) {
        $leaf = Split-Path -Leaf $fullSrc
        if ([string]::IsNullOrWhiteSpace($leaf)) { $leaf = 'data-root' }
        Write-Host ("Backing up: {0}" -f $fullSrc) -ForegroundColor Cyan
        Copy-DirChecked $fullSrc (Join-Path $backupDir $leaf) @()
      }
    } catch { throw }
  }
  $envLocalPath = Join-Path $script:AppRoot '.env.local'
  if (Test-Path -LiteralPath $envLocalPath -PathType Leaf) {
    Copy-Item -LiteralPath $envLocalPath -Destination (Join-Path $backupDir '.env.local') -Force
  }
  $backupInfo = @(
    'Pumpstation System 2 legacy updater backup',
    ("Date: {0}" -f (Get-Date -Format o)),
    ("App folder: {0}" -f $script:AppRoot),
    ("Database folder: {0}" -f $script:PgliteDir),
    ("Old version: {0}" -f $currentVersion),
    ("New version: {0}" -f $script:TargetVersion)
  )
  [IO.File]::WriteAllLines((Join-Path $backupDir 'backup-info.txt'), $backupInfo, [Text.Encoding]::UTF8)
  Write-Host ("Backup saved: {0}" -f $backupDir) -ForegroundColor Green

  Write-Title 'STEP 4/6 - Migrate real database (on this drive)'
  $env:PGLITE_DATA_DIR = $script:PgliteDir
  $env:DATABASE_URL = ''
  Invoke-Checked $nodePath @((Join-Path $script:StageDir 'scripts\init-db.mjs')) $script:StageDir 'Checking and applying database migrations...'

  Write-Title 'STEP 5/6 - Replace app files (data folders preserved)'
  $oldNext = Join-Path $script:AppRoot '.next'
  if (Test-Path -LiteralPath $oldNext -PathType Container) {
    Remove-Item -LiteralPath $oldNext -Recurse -Force
  }
  # Files removed in 1.4.58 (smart assistant) - delete known stale leftovers.
  foreach ($stalePath in @('src\app\api\assistant', 'src\components\AssistantTab.tsx', 'src\lib\local-assistant.ts')) {
    $staleFull = Join-Path $script:AppRoot $stalePath
    try {
      if (Test-Path -LiteralPath $staleFull -PathType Container) { Remove-Item -LiteralPath $staleFull -Recurse -Force }
      elseif (Test-Path -LiteralPath $staleFull -PathType Leaf) { Remove-Item -LiteralPath $staleFull -Force }
    } catch { }
  }
  $excludeDirs = @('.data', 'data', 'backups', 'node_modules')
  try {
    $extractLeaf = Split-Path -Leaf $PSScriptRoot
    if ($extractLeaf) { $excludeDirs += $extractLeaf }
  } catch { }
  $swapExtra = @('/XD') + $excludeDirs + @('/XF', '.env.local')
  Copy-DirChecked $script:StageDir $script:AppRoot $swapExtra
  Write-Host 'App files replaced. .data / data / backups / node_modules were preserved.' -ForegroundColor Green

  Write-Title 'STEP 6/6 - Relaunch and verify'
  Start-PumpstationApp $script:AppRoot $nodePath $script:PgliteDir
  $deadline = (Get-Date).AddSeconds(60)
  $portOpen = $false
  while ((Get-Date) -lt $deadline) {
    try {
      if (Test-NetConnection -ComputerName '127.0.0.1' -Port 3000 -InformationLevel Quiet -WarningAction SilentlyContinue) { $portOpen = $true; break }
    } catch { }
    Start-Sleep -Seconds 3
  }
  if ($portOpen) {
    Write-Host 'Server is listening on port 3000.' -ForegroundColor Green
  } else {
    Write-Host 'Port 3000 did not respond within 60 seconds yet; the app window shows its startup log. Give it a moment, then open http://localhost:3000' -ForegroundColor Yellow
  }

  try { Remove-Item -LiteralPath $script:StageDir -Recurse -Force } catch { }
  Write-Host ''
  Write-Host 'UPDATE COMPLETE - v1.4.58' -ForegroundColor Green
  Write-Host ("Backup: {0}" -f $backupDir)
  Write-Host 'Open http://localhost:3000 and confirm version 1.4.58 in Admin. Then, on System 2, run Auto-discover System 1 to reconnect the two systems.'
  Write-Host ("Update log: {0}" -f $script:LogFile)
  if ($script:TranscriptStarted) { try { Stop-Transcript | Out-Null } catch { } }
  exit 0
} catch {
  Write-Host ''
  Write-Host ("UPDATE FAILED: {0}" -f $_.Exception.Message) -ForegroundColor Red
  if ($script:AppStopped -and -not $script:Launched) {
    Write-Host 'Attempting to relaunch your previous app version...' -ForegroundColor Yellow
    try {
      $fallbackNode = Find-NodeExe $script:AppRoot
      if ($fallbackNode -and $script:AppRoot) { Start-PumpstationApp $script:AppRoot $fallbackNode $script:PgliteDir }
    } catch {
      Write-Host ("Relaunch of previous version also failed: {0}" -f $_.Exception.Message) -ForegroundColor Red
    }
  }
  Write-Host ("Diagnostic log: {0}" -f $script:LogFile)
  Write-Host 'Your database backup (if STEP 3 was reached) is in the app folder under backups\system2-update-* .'
  if ($script:TranscriptStarted) { try { Stop-Transcript | Out-Null } catch { } }
  exit 1
}
