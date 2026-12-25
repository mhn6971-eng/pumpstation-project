$ErrorActionPreference = 'Stop'
$installRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))
$configPath = Join-Path $installRoot 'config\install.json'

function Normalize-Path([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
  return [IO.Path]::GetFullPath($Path).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))
}

function Remove-ShortcutIfOwned([string]$Path, [string]$ExpectedInstallRoot) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
  try {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($Path)
    $target = [string]$shortcut.Arguments + ' ' + [string]$shortcut.TargetPath
    if ($target.IndexOf($ExpectedInstallRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      Remove-Item -LiteralPath $Path -Force
      Write-Host ("Removed shortcut: {0}" -f $Path)
    }
  } catch {
    Write-Warning ("Could not safely inspect shortcut {0}; it was left untouched." -f $Path)
  }
}

try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  Write-Host 'Pumpstation Remove — application only; all operational data will be preserved.' -ForegroundColor Cyan
  if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    throw 'Installation metadata was not found. Nothing was removed.'
  }
  $config = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  $configuredRoot = Normalize-Path ([string]$config.installRoot)
  if (-not $configuredRoot -or -not $configuredRoot.Equals($installRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The installation path in config does not match this Remove utility. Nothing was removed.'
  }
  $dataRoot = Normalize-Path ([string]$config.dataRoot)
  if (-not $dataRoot) { throw 'Persistent data path is missing. Nothing was removed.' }
  $installPrefix = $installRoot + [IO.Path]::DirectorySeparatorChar
  if ($dataRoot.Equals($installRoot, [StringComparison]::OrdinalIgnoreCase) -or $dataRoot.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Persistent data appears to be inside the application folder. Removal was stopped to protect the data.'
  }

  Write-Host ''
  Write-Host 'Application files to be removed:' -ForegroundColor Yellow
  Write-Host (Join-Path $installRoot 'app')
  Write-Host (Join-Path $installRoot 'runtime')
  Write-Host (Join-Path $installRoot 'cache')
  Write-Host ''
  Write-Host 'These persistent files will NOT be deleted:' -ForegroundColor Green
  Write-Host $dataRoot
  Write-Host 'Database, operator settings/PINs, reports, attachments, archives, and backups remain there.'
  Write-Host (Join-Path $installRoot 'config')
  $answer = Read-Host 'Type REMOVE to uninstall application files and shortcuts; any other input cancels'
  if ($answer -cne 'REMOVE') { Write-Host 'Cancelled; no files were changed.'; exit 0 }

  $runtimeDir = Normalize-Path ([string]$config.runtimeDir)
  $appDir = Normalize-Path ([string]$config.appDir)
  if (-not $runtimeDir -or -not $appDir -or -not $appDir.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The configured application/runtime paths are invalid. No files were removed.'
  }

  $pidPath = Join-Path $installRoot 'config\server.pid'
  $runtimePrefix = $runtimeDir + [IO.Path]::DirectorySeparatorChar
  $ownedServers = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.ExecutablePath -and $_.CommandLine -and
    (Normalize-Path ([string]$_.ExecutablePath)).StartsWith($runtimePrefix, [StringComparison]::OrdinalIgnoreCase) -and
    $_.CommandLine.IndexOf($appDir, [StringComparison]::OrdinalIgnoreCase) -ge 0
  })
  foreach ($server in $ownedServers) {
    $serverPid = [int]$server.ProcessId
    & taskkill.exe /PID $serverPid /T /F 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue }
  }
  if ($ownedServers.Count -gt 0) { Start-Sleep -Milliseconds 500 }
  if (Test-Path -LiteralPath $pidPath -PathType Leaf) { Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue }

  $desktop = [Environment]::GetFolderPath('Desktop')
  $startMenu = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs'
  Remove-ShortcutIfOwned (Join-Path $desktop 'Pumpstation.lnk') $installRoot
  Remove-ShortcutIfOwned (Join-Path $desktop 'Remove Pumpstation.lnk') $installRoot
  Remove-ShortcutIfOwned (Join-Path $startMenu 'Pumpstation.lnk') $installRoot
  Remove-ShortcutIfOwned (Join-Path $startMenu 'Remove Pumpstation.lnk') $installRoot

  foreach ($path in @((Join-Path $installRoot 'app'), (Join-Path $installRoot 'runtime'), (Join-Path $installRoot 'cache'))) {
    if (Test-Path -LiteralPath $path) {
      $full = Normalize-Path $path
      if (-not $full.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw "Refusing to delete a path outside the application folder: $full" }
      Remove-Item -LiteralPath $full -Recurse -Force
    }
  }
  foreach ($name in @('launch-pumpstation.ps1', 'launch-pumpstation.bat', 'launch-pumpstation.vbs')) {
    $path = Join-Path $installRoot $name
    if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
  }

  Write-Host ''
  Write-Host 'Pumpstation application files and shortcuts were removed.' -ForegroundColor Green
  Write-Host 'Database, reports, backups, and configuration were preserved.' -ForegroundColor Green
  Write-Host ("Preserved data: {0}" -f $dataRoot)
  Write-Host 'The small installation folder retains config and this Remove utility so a future reinstall can reuse the same data.'
} catch {
  Write-Host ("Remove stopped safely: {0}" -f $_.Exception.Message) -ForegroundColor Red
  exit 1
}
