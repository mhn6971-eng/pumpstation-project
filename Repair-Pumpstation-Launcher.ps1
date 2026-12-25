$ErrorActionPreference = 'Stop'

function Assert-AsciiUtf8Launcher([string] $Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "Launcher file was not found: $Path" }
  $bytes = [IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -lt 3 -or $bytes[0] -ne 0xEF -or $bytes[1] -ne 0xBB -or $bytes[2] -ne 0xBF) {
    throw 'The launcher does not have a UTF-8 BOM. Use the launcher from the freshly extracted repair package.'
  }
  for ($i = 3; $i -lt $bytes.Length; $i++) {
    if ($bytes[$i] -gt 0x7F) { throw 'The repair launcher contains non-ASCII source bytes and was not installed.' }
  }
}

try {
  $sourcePath = Join-Path $PSScriptRoot 'launch-pumpstation.ps1'
  Assert-AsciiUtf8Launcher $sourcePath

  $localAppData = [Environment]::GetFolderPath('LocalApplicationData')
  if ([string]::IsNullOrWhiteSpace($localAppData)) { throw 'Windows LocalAppData could not be determined.' }
  $programsRoot = [IO.Path]::GetFullPath((Join-Path $localAppData 'Programs')).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))
  $installRoot = [IO.Path]::GetFullPath((Join-Path $programsRoot 'Pumpstation')).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))
  $configPath = Join-Path $installRoot 'config\install.json'
  if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
    throw 'The existing Pumpstation installation metadata was not found. This repair changes no files.'
  }

  $config = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  $configuredRoot = [IO.Path]::GetFullPath([string]$config.installRoot).TrimEnd([char[]]@([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))
  if (-not $configuredRoot.Equals($installRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The installation metadata does not match the standard Pumpstation folder. No files were changed.'
  }
  $appDir = [IO.Path]::GetFullPath([string]$config.appDir)
  $appPrefix = $installRoot + [IO.Path]::DirectorySeparatorChar
  if (-not $appDir.StartsWith($appPrefix, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath (Join-Path $appDir 'package.json') -PathType Leaf)) {
    throw 'The application folder could not be verified. No files were changed.'
  }

  $destinationPath = Join-Path $installRoot 'launch-pumpstation.ps1'
  if (Test-Path -LiteralPath $destinationPath -PathType Leaf) {
    $backupName = 'Pumpstation-launcher-before-repair-' + [Guid]::NewGuid().ToString('N') + '.ps1'
    $backupPath = Join-Path $env:TEMP $backupName
    [IO.File]::Copy($destinationPath, $backupPath, $false)
    Write-Host ("Existing launcher backed up to: {0}" -f $backupPath)
  }

  [IO.File]::Copy($sourcePath, $destinationPath, $true)
  Assert-AsciiUtf8Launcher $destinationPath
  $sourceHash = (Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash
  $installedHash = (Get-FileHash -LiteralPath $destinationPath -Algorithm SHA256).Hash
  if ($sourceHash -ne $installedHash) { throw 'The installed launcher did not match the verified repair file.' }

  Write-Host 'Launcher repair completed. No database, reports, settings, or backups were changed.' -ForegroundColor Green
  Write-Host 'Start Pumpstation using its existing desktop shortcut. Then use the in-app updater to update the application.' -ForegroundColor Cyan
} catch {
  Write-Host ("Launcher repair stopped safely: {0}" -f $_.Exception.Message) -ForegroundColor Red
  exit 1
}
