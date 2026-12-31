$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

$NodeVersion = '22.22.2'
$NpmVersion = '10.9.4'
$Registry = 'https://registry.npmjs.org'
$UpdaterErrorLog = $env:PUMPSTATION_ERROR_LOG
if ([string]::IsNullOrWhiteSpace($UpdaterErrorLog)) { $UpdaterErrorLog = Join-Path $env:TEMP 'Pumpstation-update-error.log' }

try {
  $utf8 = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = $utf8
  [Console]::InputEncoding = $utf8
} catch { }

function Write-Host {
  [CmdletBinding()]
  param(
    [Parameter(Position = 0, ValueFromRemainingArguments = $true)] [AllowNull()] [object[]] $Object,
    [ConsoleColor] $ForegroundColor,
    [ConsoleColor] $BackgroundColor,
    [string] $Separator = ' ',
    [switch] $NoNewline
  )
  $shown = @(
    foreach ($item in $Object) {
      if ($null -eq $item) { '' }
      else { [regex]::Replace([string]$item, '[^\x00-\x7F]', '?') }
    }
  )
  $hostParams = @{ Object = $shown; Separator = $Separator }
  if ($PSBoundParameters.ContainsKey('ForegroundColor')) { $hostParams.ForegroundColor = $ForegroundColor }
  if ($PSBoundParameters.ContainsKey('BackgroundColor')) { $hostParams.BackgroundColor = $BackgroundColor }
  if ($NoNewline) { $hostParams.NoNewline = $true }
  Microsoft.PowerShell.Utility\Write-Host @hostParams
}

function Write-Title([string]$Text) {
  Write-Host ''
  Write-Host ('=' * 68) -ForegroundColor DarkCyan
  Write-Host $Text -ForegroundColor Cyan
  Write-Host ('=' * 68) -ForegroundColor DarkCyan
}

function Get-InstallRoot {
  $local = [Environment]::GetFolderPath('LocalApplicationData')
  if ([string]::IsNullOrWhiteSpace($local)) { throw 'Windows LocalAppData could not be determined.' }
  return Join-Path $local 'Programs\Pumpstation'
}

function Get-ExistingInstallRoot {
  $script:PsInstallCandidates = @()
  function Add-PsInstallCandidate([string]$Path) {
    try {
      if ([string]::IsNullOrWhiteSpace($Path)) { return }
      $full = [IO.Path]::GetFullPath($Path)
      if ($script:PsInstallCandidates -contains $full) { return }
      if (Test-Path -LiteralPath (Join-Path $full 'config\install.json') -PathType Leaf) { $script:PsInstallCandidates += $full }
    } catch { }
  }
  Add-PsInstallCandidate $env:PUMPSTATION_HOME
  if ($script:PsInstallCandidates.Count -gt 0) { return $script:PsInstallCandidates[0] }
  # Folders near this script (ZIP extracted inside/near the install root)
  try {
    $cursorPath = $PSScriptRoot
    for ($level = 0; $level -lt 5; $level++) {
      $cursorPath = Split-Path -Parent $cursorPath
      if ([string]::IsNullOrWhiteSpace($cursorPath)) { break }
      Add-PsInstallCandidate $cursorPath
      try {
        foreach ($childDir in @(Get-ChildItem -LiteralPath $cursorPath -Directory -ErrorAction SilentlyContinue)) {
          Add-PsInstallCandidate $childDir.FullName
        }
      } catch { }
    }
  } catch { }
  if ($script:PsInstallCandidates.Count -gt 0) { return $script:PsInstallCandidates[0] }
  # Running Pumpstation server process reveals the exact app folder
  try {
    $runningNodes = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue)
    foreach ($nodeProc in $runningNodes) {
      $cmdLine = [string]$nodeProc.CommandLine
      if ($cmdLine -match 'serve\.mjs') {
        $serveMatch = [regex]::Match($cmdLine, '"([^"]*\\scripts\\serve\.mjs)"')
        if (-not $serveMatch.Success) { $serveMatch = [regex]::Match($cmdLine, '(\S*\\scripts\\serve\.mjs)') }
        if ($serveMatch.Success) {
          $foundAppDir = Split-Path -Parent (Split-Path -Parent $serveMatch.Groups[1].Value)
          Add-PsInstallCandidate $foundAppDir
          try { Add-PsInstallCandidate (Split-Path -Parent $foundAppDir) } catch { }
        }
      }
    }
  } catch { }
  if ($script:PsInstallCandidates.Count -gt 0) { return $script:PsInstallCandidates[0] }
  # Desktop/Start Menu shortcut points at the install root
  try {
    $shellCom = New-Object -ComObject WScript.Shell
    $shortcutPaths = @(
      (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Pumpstation.lnk'),
      (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\Pumpstation.lnk')
    )
    foreach ($shortcutPath in $shortcutPaths) {
      try {
        if (Test-Path -LiteralPath $shortcutPath -PathType Leaf) {
          $shortcut = $shellCom.CreateShortcut($shortcutPath)
          if ($shortcut.WorkingDirectory) { Add-PsInstallCandidate ([string]$shortcut.WorkingDirectory) }
          $shortcutArgs = [string]$shortcut.Arguments
          if ($shortcutArgs -match '"([^"]+\.vbs)"') { Add-PsInstallCandidate (Split-Path -Parent $Matches[1]) }
        }
      } catch { }
    }
  } catch { }
  if ($script:PsInstallCandidates.Count -gt 0) { return $script:PsInstallCandidates[0] }
  try { Add-PsInstallCandidate (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Pumpstation') } catch { }
  try {
    foreach ($profileDir in @(Get-ChildItem -LiteralPath 'C:\Users' -Directory -ErrorAction SilentlyContinue)) {
      if ($profileDir.Name -in @('Public', 'Default', 'Default User', 'All Users')) { continue }
      Add-PsInstallCandidate (Join-Path $profileDir.FullName 'AppData\Local\Programs\Pumpstation')
    }
  } catch { }
  if ($env:ProgramData) { Add-PsInstallCandidate (Join-Path $env:ProgramData 'Pumpstation') }
  $searchRoots = @()
  try { $scriptDrive = [IO.Path]::GetPathRoot($PSScriptRoot); if ($scriptDrive) { $searchRoots += $scriptDrive } } catch { }
  foreach ($driveRoot in @('C:\', 'D:\', 'E:\')) { if (Test-Path -LiteralPath $driveRoot) { $searchRoots += $driveRoot } }
  $orderedRoots = @()
  foreach ($preferredDrive in @('D:\', 'C:\', 'E:\')) { if ($searchRoots -contains $preferredDrive) { $orderedRoots += $preferredDrive } }
  foreach ($anyRoot in $searchRoots) { if ($orderedRoots -notcontains $anyRoot) { $orderedRoots += $anyRoot } }
  foreach ($rootPath in $orderedRoots) {
    if ($script:PsInstallCandidates.Count -gt 0) { break }
    try {
      $queue = New-Object System.Collections.Generic.Queue[object]
      $queue.Enqueue([pscustomobject]@{ Path = $rootPath; Depth = 0 })
      $visitedDirs = 0
      $scanDeadline = (Get-Date).AddSeconds(90)
      while ($queue.Count -gt 0 -and $visitedDirs -lt 20000 -and (Get-Date) -lt $scanDeadline) {
        $queueItem = $queue.Dequeue()
        $currentDir = [string]$queueItem.Path
        $currentDepth = [int]$queueItem.Depth
        $visitedDirs++
        if ($visitedDirs % 2000 -eq 0) { Write-Host ("Searching drives for existing installation... ({0} folders checked)" -f $visitedDirs) -ForegroundColor DarkGray }
        if (Test-Path -LiteralPath (Join-Path $currentDir 'config\install.json') -PathType Leaf) {
          Add-PsInstallCandidate $currentDir
          if ($script:PsInstallCandidates.Count -gt 0) { break }
        }
        if ($currentDepth -ge 4) { continue }
        try {
          foreach ($childDir in @(Get-ChildItem -LiteralPath $currentDir -Directory -ErrorAction SilentlyContinue)) {
            if ($childDir.Name -in @('node_modules', '.next', '.git')) { continue }
            try {
              if ($PSScriptRoot -and $PSScriptRoot.Length -gt 3 -and $childDir.FullName.StartsWith($PSScriptRoot, [StringComparison]::OrdinalIgnoreCase)) { continue }
            } catch { }
            Add-PsInstallCandidate $childDir.FullName
            $queue.Enqueue([pscustomobject]@{ Path = $childDir.FullName; Depth = $currentDepth + 1 })
          }
          if ($script:PsInstallCandidates.Count -gt 0) { break }
        } catch { }
        if ($script:PsInstallCandidates.Count -gt 0) { break }
      }
    } catch { }
  }
  if ($script:PsInstallCandidates.Count -eq 0) { return $null }
  if ($script:PsInstallCandidates.Count -gt 1) { Write-Host ("Found existing Pumpstation installations: {0}" -f ($script:PsInstallCandidates -join '; ')) -ForegroundColor Yellow }
  return $script:PsInstallCandidates[0]
}

function Get-DependencyFingerprint([string]$LockFile) {
  $lockText = Get-Content -LiteralPath $LockFile -Raw
  $topVersionRegex = [regex]::new('(?m)^(\s*"version"\s*:\s*")[^"]*(")')
  $rootVersionRegex = [regex]::new('(?s)("packages"\s*:\s*\{\s*""\s*:\s*\{.*?"version"\s*:\s*")[^"]*(")')
  $normalized = $topVersionRegex.Replace($lockText, '$1$2', 1)
  $normalized = $rootVersionRegex.Replace($normalized, '$1$2', 1)
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($normalized))
    return ([BitConverter]::ToString($digest)).Replace('-', '').ToLowerInvariant()
  } finally { $sha.Dispose() }
}

function Test-InstalledDependencies([string]$AppDir, [string]$Fingerprint) {
  if (-not (Test-Path -LiteralPath $AppDir -PathType Container)) { return $false }
  $stamp = Join-Path $AppDir '.pumpstation-dependencies.sha256'
  if (-not (Test-Path -LiteralPath $stamp -PathType Leaf)) { return $false }
  if ((Get-Content -LiteralPath $stamp -Raw).Trim() -ne $Fingerprint) { return $false }
  foreach ($relative in @(
    'node_modules/.package-lock.json',
    'node_modules/next/package.json',
    'node_modules/drizzle-orm/package.json',
    'node_modules/@electric-sql/pglite/package.json',
    'node_modules/typescript/package.json'
  )) {
    if (-not (Test-Path -LiteralPath (Join-Path $AppDir $relative) -PathType Leaf)) { return $false }
  }
  return $true
}

function Test-RegistryOnline {
  try {
    Invoke-WebRequest -Uri "$Registry/-/ping" -Method Get -TimeoutSec 8 -UseBasicParsing | Out-Null
    return $true
  } catch { return $false }
}

function Test-LocalPortFree([int]$Port) {
  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start()
    return $true
  } catch { return $false }
  finally { if ($listener) { $listener.Stop() } }
}

function Set-AppEnvironment($Config) {
  $env:NODE_ENV = 'production'
  $env:DATABASE_URL = ''
  $env:PGLITE_DATA_DIR = $Config.databaseDir
  $env:BACKUP_DIR = $Config.backupDir
  $env:CATALOG_DIR = $Config.catalogDir
  $env:ARCHIVE_DIR = $Config.archiveDir
  $env:MIRROR_DIR = $Config.mirrorDir
  $env:PGDUMP_DIR = $Config.pgdumpDir
  $env:PROCESS_REPORT_DIR = $Config.processReportDir
  $env:PM_REPORT_DIR = $Config.pmReportDir
  $env:REPORTS_DIR = if ($Config.reportFilesDir) { $Config.reportFilesDir } else { Join-Path $Config.dataRoot 'Reports' }
  $env:ROSTER_FILE = $Config.rosterFile
  $env:SESSION_SECRET_DIR = $Config.sessionSecretDir
  $env:MIRROR_TOKEN_FILE = $Config.mirrorTokenFile
  $env:PUMPSTATION_NODE_ROLE = if ($Config.nodeRole -eq 'secondary') { 'secondary' } else { 'primary' }
  $env:PUMPSTATION_PRIMARY_URL = if ($Config.nodeRole -eq 'secondary' -and $Config.primaryUrl) { [string]$Config.primaryUrl } else { '' }
  $env:PUMPSTATION_HOME = $Config.installRoot
  $env:PUMPSTATION_APP_DIR = $Config.appDir
  $env:PUMPSTATION_DATA_ROOT = $Config.dataRoot
  $env:PUMPSTATION_LAUNCHER = Join-Path $Config.installRoot 'launch-pumpstation.ps1'
  $env:PUMPSTATION_LAUNCHER_KIND = 'powershell'
  $env:PUMPSTATION_UPDATE_STATUS_FILE = Join-Path $Config.dataRoot 'update-status.json'
  $env:PUMPSTATION_UPDATE_LOCK_FILE = Join-Path $Config.dataRoot 'update.lock'
  $env:PUMPSTATION_UPDATE_LOG_FILE = Join-Path $Config.logDir 'auto-update.log'
  $env:NEXT_TELEMETRY_DISABLED = '1'
  $env:PUMPSTATION_HTTPS_PORT = if ($Config.httpsPort) { [string]$Config.httpsPort } else { '3443' }
  $env:TRUST_PROXY = '1'
  $env:npm_config_color = 'false'
  $env:FORCE_COLOR = '0'
  $npmBin = Join-Path (Join-Path $Config.runtimeDir 'npm') 'bin'
  $env:PATH = $Config.runtimeDir + ';' + $npmBin + ';' + $env:PATH
}

function Invoke-Checked([string]$Executable, [string[]]$Arguments, [string]$WorkingDirectory, [string]$Description) {
  Write-Host $Description -ForegroundColor Cyan
  Push-Location $WorkingDirectory
  try {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw ("Command failed (exit {0}): {1}" -f $LASTEXITCODE, $Description) }
  } finally { Pop-Location }
}

function Stop-RunningPumpstation($Config, [string]$InstallRoot, [string]$AppDir) {
  $tlsPidPath = Join-Path $InstallRoot 'config\tls-proxy.pid'
  $proxyPids = @()
  if (Test-Path -LiteralPath $tlsPidPath -PathType Leaf) {
    $rawTls = (Get-Content -LiteralPath $tlsPidPath -Raw).Trim()
    $parsedTls = 0
    if ([int]::TryParse($rawTls, [ref]$parsedTls)) { $proxyPids += $parsedTls }
  }
  try {
    $managedProxies = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop | Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $_.CommandLine -match '(?i)lan-tls-proxy\.mjs'
    })
    $proxyPids += @($managedProxies | ForEach-Object { [int]$_.ProcessId })
  } catch { }
  foreach ($proxyPid in @($proxyPids | Select-Object -Unique)) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $proxyPid" -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -and $proc.CommandLine.IndexOf('lan-tls-proxy.mjs', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      & taskkill.exe /PID $proxyPid /T /F 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0) { Stop-Process -Id $proxyPid -Force -ErrorAction SilentlyContinue }
    }
  }
  Remove-Item -LiteralPath $tlsPidPath -Force -ErrorAction SilentlyContinue

  $pidPath = Join-Path $InstallRoot 'config\server.pid'
  $serverPids = @()
  if (Test-Path -LiteralPath $pidPath -PathType Leaf) {
    $rawPid = (Get-Content -LiteralPath $pidPath -Raw).Trim()
    $parsedPid = 0
    if ([int]::TryParse($rawPid, [ref]$parsedPid)) { $serverPids += $parsedPid }
  }
  try {
    $managedNodes = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop | Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    $serverPids += @($managedNodes | ForEach-Object { [int]$_.ProcessId })
  } catch { }

  foreach ($serverPid in @($serverPids | Select-Object -Unique)) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $serverPid" -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -and $proc.CommandLine.IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      & taskkill.exe /PID $serverPid /T /F 2>$null | Out-Null
      if ($LASTEXITCODE -ne 0) { Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue }
    }
  }

  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $remaining = @()
    try {
      $remaining = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop | Where-Object {
        $_.CommandLine -and $_.CommandLine.IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0
      })
    } catch { $remaining = @() }
    if ($remaining.Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
  }

  $stillAlive = @()
  try {
    $stillAlive = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction Stop | Where-Object {
      $_.CommandLine -and $_.CommandLine.IndexOf($AppDir, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
  } catch { }
  if ($stillAlive.Count -gt 0) {
    throw 'Could not stop all running Pumpstation node processes cleanly; update cancelled without modifying data.'
  }

  Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue

  $port = 3000
  try { if ($Config.port) { $port = [int]$Config.port } } catch { }
  for ($waitPort = 0; $waitPort -lt 20; $waitPort++) {
    if (Test-LocalPortFree $port) { break }
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-LocalPortFree $port)) {
    throw "Port $port is still in use after stopping Pumpstation. Close any open Pumpstation window and retry."
  }

  $guardFile = Join-Path $Config.databaseDir '.pumpstation.lock.guard'
  if (Test-Path -LiteralPath $guardFile) {
    throw 'Database lock guard is active (.pumpstation.lock.guard); update cancelled to protect the database.'
  }
  $lockFile = Join-Path $Config.databaseDir '.pumpstation.lock'
  if (Test-Path -LiteralPath $lockFile -PathType Leaf) {
    try {
      $lockInfo = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
      if ($lockInfo.pid) {
        $holder = Get-Process -Id ([int]$lockInfo.pid) -ErrorAction SilentlyContinue
        if ($holder) {
          throw ("Database is still locked by active PID {0}; update cancelled without modifying data." -f $lockInfo.pid)
        }
      }
    } catch {
      if ($_.Exception.Message -like 'Database is still locked*') { throw }
    }
  }
}

$stageApp = $null
$previousApp = $null
$appSwapped = $false

try {
  Write-Title 'STEP 1/7 - Verify existing Pumpstation installation'
  $sourceApp = Join-Path $PSScriptRoot 'pumpstation-v1.2'
  $sourcePackagePath = Join-Path $sourceApp 'package.json'
  $sourceLockPath = Join-Path $sourceApp 'package-lock.json'
  if (-not (Test-Path -LiteralPath $sourcePackagePath -PathType Leaf) -or -not (Test-Path -LiteralPath $sourceLockPath -PathType Leaf)) {
    throw 'Update package is incomplete: pumpstation-v1.2/package.json or package-lock.json is missing.'
  }
  $sourcePackage = Get-Content -LiteralPath $sourcePackagePath -Raw | ConvertFrom-Json
  $targetVersion = [string]$sourcePackage.version
  if ([string]::IsNullOrWhiteSpace($targetVersion)) { throw 'Target application version could not be read.' }

  $installRoot = Get-ExistingInstallRoot
  if ([string]::IsNullOrWhiteSpace($installRoot)) {
    $localFallback = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Pumpstation'
    throw "Existing Pumpstation installation was not found at $(Join-Path $localFallback 'config\install.json') (also searched other user profiles, ProgramData, folders near this updater, and a bounded scan of fixed drives for any config\install.json folder). If Pumpstation is installed under a different Windows user or folder, set PUMPSTATION_HOME to that installation folder and run again, or use install-windows.bat for a fresh installation."
  }
  $configPath = Join-Path $installRoot 'config\install.json'
  Write-Host ("Using existing installation: {0}" -f $installRoot) -ForegroundColor Green
  $config = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  $currentVersion = [string]$config.appVersion
  $appDir = [IO.Path]::GetFullPath([string]$config.appDir)
  $runtimeDir = [IO.Path]::GetFullPath([string]$config.runtimeDir)
  $nodePath = Join-Path $runtimeDir 'node.exe'
  $npmCli = Join-Path (Join-Path $runtimeDir 'npm') 'bin\npm-cli.js'
  if (-not (Test-Path -LiteralPath $appDir -PathType Container)) { throw "Existing app folder was not found: $appDir" }
  if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf) -or -not (Test-Path -LiteralPath $npmCli -PathType Leaf)) {
    throw "Installed Node.js runtime was not found under $runtimeDir"
  }
  if (-not (Test-Path -LiteralPath $config.databaseDir -PathType Container)) {
    throw "Existing database folder was not found: $($config.databaseDir)"
  }
  $roleLabel = if ($config.nodeRole -eq 'secondary') { 'Secondary' } else { 'Primary' }
  Write-Host ("Found existing installation: v{0} ({1})" -f $currentVersion, $roleLabel) -ForegroundColor Green
  Write-Host ("Target version: v{0}" -f $targetVersion) -ForegroundColor Cyan
  Write-Host ("Database preserved at: {0}" -f $config.databaseDir) -ForegroundColor Green

  Write-Title 'STEP 2/7 - Stage and build new version (live server stays untouched)'
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $stageApp = Join-Path $installRoot ("app.staging-$targetVersion-$stamp")
  New-Item -ItemType Directory -Path $stageApp -Force | Out-Null
  & robocopy.exe $sourceApp $stageApp /E /R:1 /W:1 /NFL /NDL /NP /XD '.git' 'node_modules' '.next' '.data' 'coverage' '.turbo' 'dist' 'out' /XF '.env' '.env.local' '.env.production' '.env.development' '.env.test' '.env.production.local' '.env.development.local' '.env.test.local' '*.log' '*.local.json' '*.zip'
  if ($LASTEXITCODE -ge 8) { throw "Could not copy application files to staging (robocopy $LASTEXITCODE)." }
  Get-ChildItem -LiteralPath $stageApp -Force -File -Recurse | Where-Object { $_.Name -like '.env*' -and $_.Name -ne '.env.example' } | Remove-Item -Force
  if (Test-Path -LiteralPath (Join-Path $appDir '.env.local') -PathType Leaf) {
    Copy-Item -LiteralPath (Join-Path $appDir '.env.local') -Destination (Join-Path $stageApp '.env.local') -Force
  }
  $carryCatalogSource = Join-Path $appDir 'public\equipment-catalogs'
  if (Test-Path -LiteralPath $carryCatalogSource -PathType Container) {
    $carryCatalogDest = Join-Path $stageApp 'public\equipment-catalogs'
    New-Item -ItemType Directory -Path $carryCatalogDest -Force | Out-Null
    Get-ChildItem -LiteralPath $carryCatalogSource -File | ForEach-Object {
      $carryCatalogFile = Join-Path $carryCatalogDest $_.Name
      if (-not (Test-Path -LiteralPath $carryCatalogFile -PathType Leaf)) {
        Copy-Item -LiteralPath $_.FullName -Destination $carryCatalogFile -Force
        Write-Host "Carried over existing catalog file: $($_.Name)" -ForegroundColor DarkGray
      }
    }
  }


  $dependencyFingerprint = Get-DependencyFingerprint $sourceLockPath
  $dependenciesReady = $false
  if (Test-InstalledDependencies $appDir $dependencyFingerprint) {
    Write-Host 'Reusing verified node_modules from existing installation (100% offline)...' -ForegroundColor Cyan
    $existingModules = Join-Path $appDir 'node_modules'
    $stageModules = Join-Path $stageApp 'node_modules'
    & robocopy.exe $existingModules $stageModules /E /R:1 /W:1 /MT:8 /NFL /NDL /NP
    if ($LASTEXITCODE -lt 8) {
      Copy-Item -LiteralPath (Join-Path $appDir '.pumpstation-dependencies.sha256') -Destination (Join-Path $stageApp '.pumpstation-dependencies.sha256') -Force
      $dependenciesReady = Test-InstalledDependencies $stageApp $dependencyFingerprint
    }
    if (-not $dependenciesReady -and (Test-Path -LiteralPath $stageModules)) {
      Remove-Item -LiteralPath $stageModules -Recurse -Force -ErrorAction SilentlyContinue
    }
  }

  Set-AppEnvironment $config
  if (-not $dependenciesReady) {
    $npmCacheDir = Join-Path $installRoot 'cache\npm'
    New-Item -ItemType Directory -Path $npmCacheDir -Force | Out-Null
    $lockHash = (Get-FileHash -LiteralPath $sourceLockPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $profileOfflineCache = Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Pumpstation-Offline-Resources') $lockHash) 'offline-vendor\npm-cache'
    $profileOfflineCacheByFingerprint = Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Pumpstation-Offline-Resources') $dependencyFingerprint) 'offline-vendor\npm-cache'
    $bundledOfflineCache = Join-Path (Join-Path $PSScriptRoot 'offline-vendor') 'npm-cache'
    $selectedOfflineCache = if (Test-Path -LiteralPath (Join-Path $bundledOfflineCache '_cacache\index-v5')) { $bundledOfflineCache } elseif (Test-Path -LiteralPath (Join-Path $profileOfflineCache '_cacache\index-v5')) { $profileOfflineCache } elseif (Test-Path -LiteralPath (Join-Path $profileOfflineCacheByFingerprint '_cacache\index-v5')) { $profileOfflineCacheByFingerprint } else { '' }
    if ($selectedOfflineCache) {
      & robocopy.exe $selectedOfflineCache $npmCacheDir /E /R:1 /W:1 /NFL /NDL /NP
      if ($LASTEXITCODE -ge 8) { throw 'Could not copy offline npm cache.' }
      Invoke-Checked -Executable $nodePath -Arguments @($npmCli, 'ci', '--include=dev', '--offline', '--no-audit', '--no-fund', '--cache', $npmCacheDir) -WorkingDirectory $stageApp -Description 'Installing locked dependencies from offline cache...'
    } elseif (Test-RegistryOnline) {
      Invoke-Checked -Executable $nodePath -Arguments @($npmCli, 'ci', '--include=dev', '--no-audit', '--no-fund', '--registry', $Registry, '--cache', $npmCacheDir) -WorkingDirectory $stageApp -Description 'Downloading and installing locked dependencies...'
    } else {
      throw 'Dependencies changed and neither matching node_modules, offline-vendor, nor internet access was available.'
    }
    [IO.File]::WriteAllText((Join-Path $stageApp '.pumpstation-dependencies.sha256'), $dependencyFingerprint, ([System.Text.UTF8Encoding]::new($false)))
  }

  Invoke-Checked -Executable $nodePath -Arguments @($npmCli, 'run', 'build') -WorkingDirectory $stageApp -Description 'Building production application (next build --webpack)...'
  if (-not (Test-Path -LiteralPath (Join-Path $stageApp '.next\BUILD_ID') -PathType Leaf)) {
    throw 'Production build did not produce .next/BUILD_ID.'
  }

  Write-Title 'STEP 3/7 - Stop running Pumpstation server safely'
  Stop-RunningPumpstation $config $installRoot $appDir
  Write-Host 'Pumpstation server stopped cleanly.' -ForegroundColor Green

  Write-Title 'STEP 4/7 - Create verified pre-update backup of Database & settings'
  $backupRoot = Join-Path $config.backupDir ("pre-update-backups\update-$targetVersion-$stamp")
  $dbBackupDir = Join-Path $backupRoot 'Database'
  New-Item -ItemType Directory -Path $dbBackupDir -Force | Out-Null
  & robocopy.exe $config.databaseDir $dbBackupDir /E /R:1 /W:1 /NFL /NDL /NP /XF '.pumpstation.lock' '.pumpstation.lock.guard'
  if ($LASTEXITCODE -ge 8) { throw "Pre-update database backup failed (robocopy $LASTEXITCODE)." }
  $dbFiles = @(Get-ChildItem -LiteralPath $config.databaseDir -File -Recurse -Force | Where-Object { $_.Name -ne '.pumpstation.lock' -and $_.Name -ne '.pumpstation.lock.guard' })
  $bkFiles = @(Get-ChildItem -LiteralPath $dbBackupDir -File -Recurse -Force)
  if ($dbFiles.Count -ne $bkFiles.Count) { throw 'Pre-update backup file count mismatch.' }
  $dbBase = [IO.Path]::GetFullPath($config.databaseDir).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)) + [IO.Path]::DirectorySeparatorChar
  foreach ($f in $dbFiles) {
    $rel = $f.FullName.Substring($dbBase.Length)
    $dst = Join-Path $dbBackupDir $rel
    if (-not (Test-Path -LiteralPath $dst -PathType Leaf)) { throw "Pre-update backup missing: $rel" }
    $h1 = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
    $h2 = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash
    if ($h1 -ne $h2) { throw "Pre-update backup SHA-256 mismatch: $rel" }
  }
  Copy-Item -LiteralPath $configPath -Destination (Join-Path $backupRoot 'install.json') -Force
  Write-Host ("Verified database backup saved to: {0}" -f $backupRoot) -ForegroundColor Green

  Write-Title 'STEP 5/7 - Apply database migrations (non-destructive)'
  Invoke-Checked -Executable $nodePath -Arguments @((Join-Path $stageApp 'scripts\init-db.mjs')) -WorkingDirectory $stageApp -Description 'Checking and applying database migrations...'

  Write-Title 'STEP 6/7 - Activate new version and preserve configuration'
  $previousApp = Join-Path $installRoot ("app.previous-$currentVersion-$stamp")
  Rename-Item -LiteralPath $appDir -NewName (Split-Path -Leaf $previousApp)
  try {
    Rename-Item -LiteralPath $stageApp -NewName (Split-Path -Leaf $appDir)
    $appSwapped = $true
  } catch {
    if ((Test-Path -LiteralPath $previousApp) -and -not (Test-Path -LiteralPath $appDir)) {
      Rename-Item -LiteralPath $previousApp -NewName (Split-Path -Leaf $appDir) -ErrorAction SilentlyContinue
    }
    throw
  }

  $config.appVersion = $targetVersion
  if ($config.PSObject.Properties.Name -contains 'assistantModel') { $config.PSObject.Properties.Remove('assistantModel') }
  $configJson = $config | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($configPath, $configJson, ([System.Text.UTF8Encoding]::new($false)))

  foreach ($helperFile in @('launch-pumpstation.ps1', 'launch-pumpstation.bat', 'launch-pumpstation.vbs', 'Remove-Pumpstation.ps1', 'Remove-Pumpstation.bat', 'Enable-LAN-HTTPS.ps1', 'Enable-LAN-HTTPS.bat')) {
    $srcHelper = Join-Path $PSScriptRoot $helperFile
    if (Test-Path -LiteralPath $srcHelper -PathType Leaf) {
      Copy-Item -LiteralPath $srcHelper -Destination (Join-Path $installRoot $helperFile) -Force
    }
  }

  # Auto-start at Windows sign-in: refresh Desktop + Startup shortcuts to the hidden VBS launcher.
  try {
    $launcherVbsPath = Join-Path $installRoot 'launch-pumpstation.vbs'
    if (Test-Path -LiteralPath $launcherVbsPath -PathType Leaf) {
      $shellCom = New-Object -ComObject WScript.Shell
      foreach ($shortcutPath in @((Join-Path ([Environment]::GetFolderPath('Startup')) 'Pumpstation.lnk'), (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Pumpstation.lnk'))) {
        try {
          $shortcut = $shellCom.CreateShortcut($shortcutPath)
          $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
          $shortcut.Arguments = '"' + $launcherVbsPath + '"'
          $shortcut.WorkingDirectory = $installRoot
          $shortcut.Description = 'Pumpstation monitoring system'
          $iconPath = Join-Path $appDir 'public\brand\logo.ico'
          if (Test-Path -LiteralPath $iconPath) { $shortcut.IconLocation = $iconPath + ',0' } else { $shortcut.IconLocation = $env:SystemRoot + '\System32\shell32.dll,220' }
          $shortcut.Save()
        } catch { }
      }
    }
  } catch { }
  Write-Title 'STEP 7/7 - Start Pumpstation and verify health'
  $launcherPath = Join-Path $installRoot 'launch-pumpstation.ps1'
  $env:PUMPSTATION_LAUNCHER_HIDDEN = '0'
  $env:PUMPSTATION_SKIP_BROWSER = '1'
  & (Join-Path $PSHOME 'powershell.exe') -NoProfile -ExecutionPolicy Bypass -File $launcherPath
  Remove-Item Env:\PUMPSTATION_SKIP_BROWSER -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -ne 0) { throw 'Updated Pumpstation failed to start. Check Logs folder and pre-update backup.' }

  $finalConfig = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  $appPort = if ($finalConfig.port) { [int]$finalConfig.port } else { 3000 }
  $appUrl = "http://127.0.0.1:$appPort"
  $health = Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 10
  if (-not $health.ok -or $health.version -ne $targetVersion) {
    throw ("Health verification failed: expected v{0}, got {1}" -f $targetVersion, $health.version)
  }

  try {
    Start-Process $appUrl -ErrorAction Stop
    Write-Host 'Pumpstation opened in your default browser.' -ForegroundColor Green
  } catch {
    Write-Host ("Open this URL in your browser: {0}" -f $appUrl) -ForegroundColor Yellow
  }

  Write-Title ("UPDATE COMPLETE - v{0}" -f $targetVersion)
  Write-Host ("Previous app retained at: {0}" -f $previousApp) -ForegroundColor Cyan
  Write-Host ("Pre-update DB backup at:  {0}" -f $backupRoot) -ForegroundColor Cyan
  Write-Host 'All operational data, reports, PINs, settings, and LAN certificates were preserved.' -ForegroundColor Green
} catch {
  $caught = $_
  if ($stageApp -and -not $appSwapped -and (Test-Path -LiteralPath $stageApp)) {
    Remove-Item -LiteralPath $stageApp -Recurse -Force -ErrorAction SilentlyContinue
  }
  $details = @(
    ("Time: {0}" -f (Get-Date -Format o)),
    ("Message: {0}" -f $caught.Exception.Message),
    ("Position: {0}" -f $caught.InvocationInfo.PositionMessage),
    ("Script stack: {0}" -f $caught.ScriptStackTrace)
  ) -join "`r`n"
  try { [IO.File]::AppendAllText($UpdaterErrorLog, "`r`n" + $details + "`r`n", ([System.Text.UTF8Encoding]::new($false))) } catch { }
  Write-Host ''
  Write-Host ('UPDATE FAILED: ' + $caught.Exception.Message) -ForegroundColor Red
  Write-Host ("Diagnostic log saved to: {0}" -f $UpdaterErrorLog) -ForegroundColor Yellow
  Write-Host 'Your existing database and backups were preserved.' -ForegroundColor Yellow
  exit 1
}
