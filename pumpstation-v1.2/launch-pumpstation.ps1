$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$installRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$updateLaunch = -not [string]::IsNullOrWhiteSpace($env:PUMPSTATION_UPDATE_STOP_TOKEN)
# Detached update launches have no visible console; record early errors even if
# the server has not started yet. Never record the single-use stop token.
function Write-LauncherDiagnostic([string]$Message) {
  if (-not $updateLaunch) { return }
  try {
    $target = $env:PUMPSTATION_UPDATE_LOG_FILE
    if ([string]::IsNullOrWhiteSpace($target)) { $target = Join-Path $installRoot 'config\launcher-update.log' }
    $line = "$(Get-Date -Format o)  Launcher: $Message`r`n"
    [IO.File]::AppendAllText($target, $line, ([System.Text.UTF8Encoding]::new($false)))
  } catch { }
}
Write-LauncherDiagnostic 'Starting update hand-off'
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
function Read-Host {
  [CmdletBinding()]
  param([Parameter(Position = 0)] [string] $Prompt = '', [switch] $AsSecureString)
  if ($updateLaunch) { Write-LauncherDiagnostic "Prompt skipped during update: $Prompt"; return '' }
  if ($env:PUMPSTATION_LAUNCHER_HIDDEN -eq '1') {
    try {
      $popup = New-Object -ComObject WScript.Shell
      $popup.Popup([string]$Prompt, 0, 'Pumpstation', 16) | Out-Null
    } catch { }
    return ''
  }
  $Prompt = [regex]::Replace($Prompt, '[^\x00-\x7F]', '?')
  if ($AsSecureString) { return Microsoft.PowerShell.Utility\Read-Host -Prompt $Prompt -AsSecureString }
  return Microsoft.PowerShell.Utility\Read-Host -Prompt $Prompt
}
trap {
  $message = $_.Exception.Message
  Write-LauncherDiagnostic "ERROR: $message"
  if ($updateLaunch) {
    # A modal popup can wait forever in an unattended update session.
  } elseif ($env:PUMPSTATION_LAUNCHER_HIDDEN -eq '1') {
    try { $popup = New-Object -ComObject WScript.Shell; $popup.Popup("Pumpstation could not start.`r`n`r`n$message", 0, 'Pumpstation', 16) | Out-Null } catch { }
  } else {
    Write-Host $message -ForegroundColor Red
  }
  exit 1
}
# The updater bundled with releases before 1.4.33 checks only its original PORT.
# Preserve that port before the normal launcher initializes its defaults.
$updaterRequestedPort = 0
if ($updateLaunch) {
  $parsedUpdaterPort = 0
  if ([int]::TryParse([string]$env:PORT, [ref]$parsedUpdaterPort) -and $parsedUpdaterPort -ge 1024 -and $parsedUpdaterPort -le 65535) {
    $updaterRequestedPort = $parsedUpdaterPort
  }
}
$skipBrowser = $env:PUMPSTATION_SKIP_BROWSER -eq '1' -or $updateLaunch
Remove-Item Env:\PUMPSTATION_SKIP_BROWSER -ErrorAction SilentlyContinue
# The updater needs this token in the new server to stop a failed candidate and
# clears it via the authenticated DELETE endpoint after a successful health check.
if (-not $updateLaunch) { Remove-Item Env:\PUMPSTATION_UPDATE_STOP_TOKEN -ErrorAction SilentlyContinue }
$configPath = Join-Path $installRoot 'config\install.json'
if (-not (Test-Path -LiteralPath $configPath)) {
  Write-Host 'Pumpstation is not installed. Run install-windows.bat first.' -ForegroundColor Red
  Read-Host 'Press Enter to close this window.'
  exit 1
}
$configJson = [IO.File]::ReadAllText($configPath, [System.Text.Encoding]::UTF8)
$config = $configJson | ConvertFrom-Json
Write-LauncherDiagnostic "Configuration loaded; expected version: $($config.appVersion)"
$nodePath = Join-Path $config.runtimeDir 'node.exe'
$serveScript = Join-Path $config.appDir 'scripts\serve.mjs'
if (-not (Test-Path -LiteralPath $nodePath) -or -not (Test-Path -LiteralPath $serveScript) -or -not (Test-Path -LiteralPath (Join-Path $config.appDir 'node_modules\next\dist\bin\next'))) {
  Write-Host 'The runtime or application files are incomplete. Run the installer again.' -ForegroundColor Red
  Read-Host 'Press Enter to close this window.'
  exit 1
}

$env:NODE_ENV = 'production'
$env:PUMPSTATION_NODE_ROLE = if ($config.nodeRole -eq 'secondary') { 'secondary' } else { 'primary' }
$env:PUMPSTATION_PRIMARY_URL = if ($config.nodeRole -eq 'secondary') { [string]$config.primaryUrl } else { '' }
$env:PORT = '3000'
$env:DATABASE_URL = ''
$env:PGLITE_DATA_DIR = $config.databaseDir
$env:BACKUP_DIR = $config.backupDir
$env:CATALOG_DIR = $config.catalogDir
$env:ARCHIVE_DIR = $config.archiveDir
$env:MIRROR_DIR = $config.mirrorDir
$env:PGDUMP_DIR = $config.pgdumpDir
$env:PROCESS_REPORT_DIR = $config.processReportDir
$env:PM_REPORT_DIR = $config.pmReportDir
$env:REPORTS_DIR = if ($config.reportFilesDir) { $config.reportFilesDir } else { Join-Path $config.dataRoot 'گزارش‌ها' }
$env:ROSTER_FILE = $config.rosterFile
$env:SESSION_SECRET_DIR = $config.sessionSecretDir
$env:MIRROR_TOKEN_FILE = $config.mirrorTokenFile
$env:PUMPSTATION_HOME = $config.installRoot
$env:PUMPSTATION_APP_DIR = $config.appDir
$env:PUMPSTATION_DATA_ROOT = $config.dataRoot
$env:PUMPSTATION_LAUNCHER = Join-Path $installRoot 'launch-pumpstation.ps1'
$env:PUMPSTATION_LAUNCHER_KIND = 'powershell'
$env:PUMPSTATION_UPDATE_STATUS_FILE = Join-Path $config.dataRoot 'update-status.json'
$env:PUMPSTATION_UPDATE_LOCK_FILE = Join-Path $config.dataRoot 'update.lock'
$env:PUMPSTATION_UPDATE_LOG_FILE = Join-Path $config.logDir 'auto-update.log'
$env:NEXT_TELEMETRY_DISABLED = '1'
$httpsPort = 3443
try {
  $savedHttpsPort = [int]$config.httpsPort
  if ($savedHttpsPort -ge 1024 -and $savedHttpsPort -le 65535) { $httpsPort = $savedHttpsPort }
} catch { }
$env:PUMPSTATION_HTTPS_PORT = [string]$httpsPort
$env:TRUST_PROXY = '1'
$npmBin = Join-Path (Join-Path $config.runtimeDir 'npm') 'bin'
$env:PATH = $config.runtimeDir + ';' + $npmBin + ';' + (Join-Path $config.appDir 'node_modules\.bin') + ';' + $env:PATH

$preferredPort = 3000
try {
  $savedPort = [int]$config.port
  if ($savedPort -ge 1024 -and $savedPort -le 65535) { $preferredPort = $savedPort }
} catch { }
# Compatibility with the currently installed updater: its health probe is fixed to PORT.
# On updater restarts, use exactly that same port rather than the possibly stale config port.
if ($updateLaunch -and $updaterRequestedPort -ge 1024 -and $updaterRequestedPort -le 65535) {
  $preferredPort = $updaterRequestedPort
}
$port = $preferredPort
$baseUrl = "http://127.0.0.1:$port"
function Set-ConfigPort([int]$Value) {
  if ($config.PSObject.Properties.Name -contains 'port') { $config.port = $Value }
  else { $config | Add-Member -NotePropertyName port -NotePropertyValue $Value }
}
$pidPath = Join-Path $installRoot 'config\server.pid'
$logsDir = $config.logDir
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

function Test-LocalPortFree([int]$Port) {
  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start()
    return $true
  } catch { return $false }
  finally { if ($listener) { $listener.Stop() } }
}

function ConvertTo-DerLength([int]$Length) {
  if ($Length -lt 128) { return [byte[]]@([byte]$Length) }
  $bytes = [System.Collections.Generic.List[byte]]::new()
  $v = $Length
  while ($v -gt 0) { $bytes.Insert(0, [byte]($v -band 0xFF)); $v = $v -shr 8 }
  $bytes.Insert(0, [byte](0x80 -bor $bytes.Count))
  return $bytes.ToArray()
}

function New-DerSequence([byte[]]$Body) {
  return [byte[]]@([byte]0x30) + (ConvertTo-DerLength $Body.Length) + $Body
}

function New-DerInteger([byte[]]$Raw) {
  $list = [System.Collections.Generic.List[byte]]::new()
  $i = 0
  while ($i -lt ($Raw.Length - 1) -and $Raw[$i] -eq 0) { $i++ }
  if ($Raw[$i] -ge 0x80) { $list.Add(0) }
  for ($j = $i; $j -lt $Raw.Length; $j++) { $list.Add($Raw[$j]) }
  $arr = $list.ToArray()
  return [byte[]]@([byte]0x02) + (ConvertTo-DerLength $arr.Length) + $arr
}

function Ensure-LanTlsCertificate([string]$TlsDir) {
  $certPath = Join-Path $TlsDir 'server.crt'
  $keyPath = Join-Path $TlsDir 'server.key'
  if ((Test-Path -LiteralPath $certPath) -and (Test-Path -LiteralPath $keyPath)) {
    return @{ cert = $certPath; key = $keyPath }
  }
  try {
    New-Item -ItemType Directory -Path $TlsDir -Force | Out-Null
    $sanParts = [System.Collections.Generic.List[string]]::new()
    $sanParts.Add('dns=localhost')
    $sanParts.Add('ipaddress=127.0.0.1')
    try {
      $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object {
        $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)'
      }
      foreach ($entry in $ips) {
        $item = 'ipaddress=' + $entry.IPAddress
        if (-not $sanParts.Contains($item)) { $sanParts.Add($item) }
      }
    } catch { }
    $sanText = $sanParts -join '&'
    $cert = New-SelfSignedCertificate -CertStoreLocation 'Cert:\CurrentUser\My' -Subject 'CN=Pumpstation-LAN' -TextExtension @("2.5.29.17={text}$sanText") -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(10) -ErrorAction Stop
    try {
      $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
      $p = $rsa.ExportParameters($true)
      $seqBody = (New-DerInteger ([byte[]]@(0))) +
        (New-DerInteger $p.Modulus) +
        (New-DerInteger $p.Exponent) +
        (New-DerInteger $p.D) +
        (New-DerInteger $p.P) +
        (New-DerInteger $p.Q) +
        (New-DerInteger $p.DP) +
        (New-DerInteger $p.DQ) +
        (New-DerInteger $p.InverseQ)
      $pkBytes = New-DerSequence $seqBody
      $keyPem = "-----BEGIN RSA PRIVATE KEY-----`r`n" + [Convert]::ToBase64String($pkBytes, [Base64FormattingOptions]::InsertLineBreaks) + "`r`n-----END RSA PRIVATE KEY-----`r`n"
      $certPem = "-----BEGIN CERTIFICATE-----`r`n" + [Convert]::ToBase64String($cert.RawData, [Base64FormattingOptions]::InsertLineBreaks) + "`r`n-----END CERTIFICATE-----`r`n"
      [IO.File]::WriteAllText($certPath, $certPem, ([System.Text.UTF8Encoding]::new($false)))
      [IO.File]::WriteAllText($keyPath, $keyPem, ([System.Text.UTF8Encoding]::new($false)))
      return @{ cert = $certPath; key = $keyPath }
    } finally {
      Remove-Item -LiteralPath ("Cert:\CurrentUser\My\" + $cert.Thumbprint) -Force -ErrorAction SilentlyContinue
    }
  } catch {
    Write-LauncherDiagnostic ("LAN TLS certificate generation skipped: " + $_.Exception.Message)
    return $null
  }
}

$running = $false
if (Test-Path -LiteralPath $pidPath) {
  $savedPid = 0
  $rawPid = (Get-Content -LiteralPath $pidPath -Raw).Trim()
  if ([int]::TryParse($rawPid, [ref]$savedPid)) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $savedPid" -ErrorAction SilentlyContinue
    if ($process -and $process.CommandLine -and $process.CommandLine.IndexOf($config.appDir, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      try {
        $health = Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 2
        $running = [bool]$health.ok -and $health.version -eq $config.appVersion
      } catch { $running = $false }
      if (-not $running) {
        & taskkill.exe /PID $savedPid /T /F 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) { Stop-Process -Id $savedPid -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 1
      }
    }
  }
  if (-not $running) { Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue }
}

# If the PID file was lost but this exact app is already healthy on its configured port,
# reuse it instead of starting a duplicate server.
if (-not $running) {
  try {
    $health = Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 2
    $running = [bool]$health.ok -and $health.version -eq $config.appVersion
  } catch { $running = $false }
}

if (-not $running) {
  if (-not (Test-LocalPortFree $port)) {
    if ($updateLaunch) {
      $ownerPid = 0
      try {
        $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
        if ($listener) { $ownerPid = [int]$listener.OwningProcess }
      } catch { }
      $failure = Join-Path $logsDir 'launch-failure.txt'
      [IO.File]::WriteAllText(
        $failure,
        "وقت: $(Get-Date -Format o)`r`nراه‌اندازی پس از به‌روزرسانی روی پورت اصلی $port انجام نشد؛ پورت در اختیار PID $ownerPid است. برای جلوگیری از اجرای دو نسخه با یک دیتابیس، روی پورت جایگزین سرور دیگری اجرا نشد.`r`nنسخهٔ مورد انتظار: $($config.appVersion)`r`n",
        ([System.Text.UTF8Encoding]::new($false))
      )
      throw "Update restart refused to use an alternate port: $port is occupied by PID $ownerPid."
    }
    $found = $false
    for ($candidate = $preferredPort + 1; $candidate -le [Math]::Min(65535, $preferredPort + 30); $candidate++) {
      if (Test-LocalPortFree $candidate) { $port = $candidate; $found = $true; break }
    }
    if (-not $found) { throw 'No free application port was found in the next 30 ports.' }
    Set-ConfigPort $port
    [IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 8), ([System.Text.UTF8Encoding]::new($false)))
  }
  $env:PORT = [string]$port
  $baseUrl = "http://127.0.0.1:$port"
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $stdoutLog = Join-Path $logsDir "server-$stamp.log"
  $stderrLog = Join-Path $logsDir "server-error-$stamp.log"
  $argumentLine = '"' + $serveScript + '" start'
  Write-LauncherDiagnostic "Starting server on port $port; logs: $stdoutLog ; $stderrLog"
  try {
    $proc = Start-Process -FilePath $nodePath -ArgumentList $argumentLine -WorkingDirectory $config.appDir -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru -ErrorAction Stop
  } catch {
    $failure = Join-Path $logsDir 'launch-failure.txt'
    [IO.File]::WriteAllText($failure, "وقت: $(Get-Date -Format o)`r`nخطا: $($_.Exception.Message)`r`nNode: $nodePath`r`nScript: $serveScript`r`nWorking directory: $($config.appDir)`r`n", ([System.Text.UTF8Encoding]::new($false)))
    Write-Host ("Could not start the server process. Details: {0}" -f $failure) -ForegroundColor Red
    Read-Host 'Press Enter to close this window.'
    exit 1
  }
  [IO.File]::WriteAllText($pidPath, [string]$proc.Id, ([System.Text.UTF8Encoding]::new($false)))
  $ready = $false
  for ($i = 0; $i -lt 45; $i++) {
    Start-Sleep -Seconds 1
    $proc.Refresh()
    if ($proc.HasExited) { break }
    try {
      $health = Invoke-RestMethod -Uri "$baseUrl/api/health" -TimeoutSec 2
      if ($health.ok -and $health.version -eq $config.appVersion) { $ready = $true; break }
    } catch { }
  }
  if (-not $ready) {
    Write-LauncherDiagnostic "Server did not become ready on port $port; error log: $stderrLog"
    if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
    $failure = Join-Path $logsDir 'launch-failure.txt'
    [IO.File]::WriteAllText($failure, "وقت: $(Get-Date -Format o)`r`nبرنامه: $($config.appDir)`r`nپورت: $port`r`nنسخهٔ مورد انتظار: $($config.appVersion)`r`nخروجی خطا: $stderrLog`r`n", ([System.Text.UTF8Encoding]::new($false)))
    Write-Host ("Pumpstation did not become ready on port {0}." -f $port) -ForegroundColor Red
    Write-Host ("Server error log: {0}" -f $stderrLog) -ForegroundColor Yellow
    Write-Host ("Server output log: {0}" -f $stdoutLog) -ForegroundColor Yellow
    Read-Host 'Press Enter to close this window.'
    exit 1
  }
  Set-ConfigPort $port
  [IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 8), ([System.Text.UTF8Encoding]::new($false)))
}

$lanProxyScript = Join-Path $config.appDir 'scripts\lan-tls-proxy.mjs'
$tlsDir = Join-Path $installRoot 'config\tls'
$tlsPidPath = Join-Path $installRoot 'config\tls-proxy.pid'
if (Test-Path -LiteralPath $lanProxyScript) {
  $tlsFiles = Ensure-LanTlsCertificate $tlsDir
  if ($tlsFiles) {
    $proxyRunning = $false
    if (Test-Path -LiteralPath $tlsPidPath) {
      $savedProxyPid = 0
      $rawProxyPid = (Get-Content -LiteralPath $tlsPidPath -Raw).Trim()
      if ([int]::TryParse($rawProxyPid, [ref]$savedProxyPid)) {
        $proxyProc = Get-CimInstance Win32_Process -Filter "ProcessId = $savedProxyPid" -ErrorAction SilentlyContinue
        if ($proxyProc -and $proxyProc.CommandLine -and $proxyProc.CommandLine.IndexOf('lan-tls-proxy.mjs', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
          $proxyRunning = $true
        }
      }
      if (-not $proxyRunning) { Remove-Item -LiteralPath $tlsPidPath -Force -ErrorAction SilentlyContinue }
    }
    if (-not $proxyRunning) {
      try {
        $env:TLS_CERT_FILE = $tlsFiles.cert
        $env:TLS_KEY_FILE = $tlsFiles.key
        $env:HTTPS_PORT = [string]$httpsPort
        $env:TARGET_PORT = [string]$port
        $proxyOut = Join-Path $logsDir 'lan-tls-proxy.log'
        $proxyErr = Join-Path $logsDir 'lan-tls-proxy-error.log'
        $proxyProc = Start-Process -FilePath $nodePath -ArgumentList ('"' + $lanProxyScript + '"') -WorkingDirectory $config.appDir -WindowStyle Hidden -RedirectStandardOutput $proxyOut -RedirectStandardError $proxyErr -PassThru -ErrorAction Stop
        [IO.File]::WriteAllText($tlsPidPath, [string]$proxyProc.Id, ([System.Text.UTF8Encoding]::new($false)))
      } catch {
        Write-LauncherDiagnostic ("LAN TLS proxy start skipped: " + $_.Exception.Message)
      }
    }
  }
}

Write-LauncherDiagnostic "Server ready on port $port"
if ($skipBrowser) {
  Write-Host ("Pumpstation server is ready: {0}" -f $baseUrl) -ForegroundColor Green
} else {
  try {
    Start-Process $baseUrl -ErrorAction Stop
    Write-Host ("Pumpstation is ready: {0}" -f $baseUrl) -ForegroundColor Green
  } catch {
    Write-Host ("The server is ready, but the browser did not open. Open this URL: {0}" -f $baseUrl) -ForegroundColor Yellow
  }
}
