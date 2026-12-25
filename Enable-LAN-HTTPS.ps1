param(
  [ValidateSet('', 'SetupSystem1', 'TrustSystem2')]
  [string]$Mode = '',
  [string]$InstallRoot = '',
  [string]$CertFile = '',
  [switch]$ForceRegenerate
)

$ErrorActionPreference = 'Stop'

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

function Resolve-PumpstationInstallRoot([string]$ExplicitRoot) {
  if (-not [string]::IsNullOrWhiteSpace($ExplicitRoot) -and (Test-Path -LiteralPath (Join-Path $ExplicitRoot 'config\install.json') -PathType Leaf)) {
    return $ExplicitRoot
  }
  $localAppData = [Environment]::GetFolderPath('LocalApplicationData')
  $programsRoot = Join-Path $localAppData 'Programs'
  $candidates = [System.Collections.Generic.List[string]]::new()
  $defaultRoot = Join-Path $programsRoot 'Pumpstation'
  if (Test-Path -LiteralPath (Join-Path $defaultRoot 'config\install.json') -PathType Leaf) {
    $candidates.Add($defaultRoot)
  }
  if (Test-Path -LiteralPath $programsRoot -PathType Container) {
    foreach ($dir in (Get-ChildItem -LiteralPath $programsRoot -Directory -Filter 'Pumpstation-Fresh-*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)) {
      if (Test-Path -LiteralPath (Join-Path $dir.FullName 'config\install.json') -PathType Leaf) {
        $candidates.Add($dir.FullName)
      }
    }
  }
  if ($candidates.Count -eq 0) { return '' }
  if ($candidates.Count -eq 1) { return $candidates[0] }
  Write-Host 'Multiple Pumpstation installations were found:' -ForegroundColor Cyan
  for ($idx = 0; $idx -lt $candidates.Count; $idx++) {
    Write-Host ("  [{0}] {1}" -f ($idx + 1), $candidates[$idx])
  }
  $pick = Read-Host 'Enter installation number (default 1)'
  $num = 1
  if ([int]::TryParse($pick, [ref]$num) -and $num -ge 1 -and $num -le $candidates.Count) {
    return $candidates[$num - 1]
  }
  return $candidates[0]
}

function Test-IsAdministrator {
  try {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { return $false }
}

function Import-RootCertificate([string]$CerPath) {
  $certObj = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CerPath)
  $storeLocation = if (Test-IsAdministrator) { 'LocalMachine' } else { 'CurrentUser' }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', $storeLocation)
  $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
  try {
    $existing = $store.Certificates.Find([System.Security.Cryptography.X509Certificates.X509FindType]::FindByThumbprint, $certObj.Thumbprint, $false)
    if ($existing.Count -eq 0) {
      $store.Add($certObj)
      Write-Host ("Trusted Root certificate installed in {0}\Root (Thumbprint: {1})." -f $storeLocation, $certObj.Thumbprint) -ForegroundColor Green
    } else {
      Write-Host ("Trusted Root certificate is already installed in {0}\Root." -f $storeLocation) -ForegroundColor Green
    }
  } finally {
    $store.Close()
  }
}

function Ensure-LanCertificate([string]$TlsDir, [switch]$Regenerate) {
  New-Item -ItemType Directory -Path $TlsDir -Force | Out-Null
  $certPath = Join-Path $TlsDir 'server.crt'
  $keyPath = Join-Path $TlsDir 'server.key'
  $cerPath = Join-Path $TlsDir 'pumpstation-system1-lan.cer'

  $lanIps = [System.Collections.Generic.List[string]]::new()
  try {
    $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object {
      $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)'
    }
    foreach ($entry in $ips) {
      if (-not $lanIps.Contains($entry.IPAddress)) { $lanIps.Add($entry.IPAddress) }
    }
  } catch { }

  if ($Regenerate -or -not (Test-Path -LiteralPath $certPath -PathType Leaf) -or -not (Test-Path -LiteralPath $keyPath -PathType Leaf)) {
    $sanParts = [System.Collections.Generic.List[string]]::new()
    $sanParts.Add('dns=localhost')
    if (-not [string]::IsNullOrWhiteSpace($env:COMPUTERNAME)) {
      $sanParts.Add('dns=' + $env:COMPUTERNAME.ToLowerInvariant())
    }
    $sanParts.Add('ipaddress=127.0.0.1')
    foreach ($ip in $lanIps) { $sanParts.Add('ipaddress=' + $ip) }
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
    } finally {
      Remove-Item -LiteralPath ("Cert:\CurrentUser\My\" + $cert.Thumbprint) -Force -ErrorAction SilentlyContinue
    }
  }

  Copy-Item -LiteralPath $certPath -Destination $cerPath -Force
  $desktopCer = Join-Path ([Environment]::GetFolderPath('Desktop')) 'pumpstation-system1-lan.cer'
  Copy-Item -LiteralPath $certPath -Destination $desktopCer -Force
  return @{ cert = $certPath; key = $keyPath; cer = $cerPath; desktopCer = $desktopCer; ips = $lanIps }
}

if ([string]::IsNullOrWhiteSpace($Mode)) {
  Write-Host 'Select an action:' -ForegroundColor Cyan
  Write-Host '  [1] System 1 (Primary) - Generate/refresh local HTTPS cert, trust it, and prepare LAN firewall'
  Write-Host '  [2] System 2 (Secondary / Client PC) - Import System 1 certificate into Windows Trusted Root'
  $choice = (Read-Host 'Enter 1 or 2').Trim()
  if ($choice -eq '1') { $Mode = 'SetupSystem1' }
  elseif ($choice -eq '2') { $Mode = 'TrustSystem2' }
  else { throw 'Cancelled: enter 1 or 2.' }
}

if ($Mode -eq 'SetupSystem1') {
  $resolvedRoot = Resolve-PumpstationInstallRoot $InstallRoot
  if ([string]::IsNullOrWhiteSpace($resolvedRoot)) {
    throw 'Installed Pumpstation was not found. Install Pumpstation first via install-windows.bat.'
  }
  $config = [IO.File]::ReadAllText((Join-Path $resolvedRoot 'config\install.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
  $httpsPort = 3443
  try {
    $p = [int]$config.httpsPort
    if ($p -ge 1024 -and $p -le 65535) { $httpsPort = $p }
  } catch { }

  $tlsDir = Join-Path $resolvedRoot 'config\tls'
  $tlsInfo = Ensure-LanCertificate -TlsDir $tlsDir -Regenerate:$ForceRegenerate
  Import-RootCertificate $tlsInfo.cer

  if (Test-IsAdministrator) {
    $ruleName = "Pumpstation LAN HTTPS (TCP $httpsPort)"
    & netsh.exe advfirewall firewall delete rule name="$ruleName" >$null 2>&1
    & netsh.exe advfirewall firewall add rule name="$ruleName" dir=in action=allow protocol=TCP localport=$httpsPort profile=private,domain >$null 2>&1
    if ($LASTEXITCODE -eq 0) {
      Write-Host ("Windows Firewall rule added for inbound TCP port {0} (Private/Domain)." -f $httpsPort) -ForegroundColor Green
    } else {
      Write-Host ("Could not add Windows Firewall rule automatically. Run as Admin: netsh advfirewall firewall add rule name=""Pumpstation LAN HTTPS"" dir=in action=allow protocol=TCP localport={0}" -f $httpsPort) -ForegroundColor Yellow
    }
  } else {
    Write-Host ("Note: Not running as Administrator. To allow System 2 through Windows Firewall on port {0}, run an Elevated PowerShell/CMD and execute:" -f $httpsPort) -ForegroundColor Yellow
    Write-Host ("  netsh advfirewall firewall add rule name=""Pumpstation LAN HTTPS"" dir=in action=allow protocol=TCP localport={0} profile=private,domain" -f $httpsPort) -ForegroundColor Cyan
  }

  Write-Host ''
  Write-Host ("Exported System 1 public certificate to Desktop: {0}" -f $tlsInfo.desktopCer) -ForegroundColor Green
  Write-Host 'Copy pumpstation-system1-lan.cer to System 2 and run Enable-LAN-HTTPS.bat (option 2).' -ForegroundColor Cyan
  if ($tlsInfo.ips.Count -gt 0) {
    Write-Host 'System 1 LAN HTTPS URLs (after launching Pumpstation):' -ForegroundColor Green
    foreach ($ip in $tlsInfo.ips) {
      Write-Host ("  https://{0}:{1}" -f $ip, $httpsPort) -ForegroundColor White
    }
  }
  Write-Host 'If System 1 LAN IP changes in the future, rerun Enable-LAN-HTTPS.bat with -ForceRegenerate (or delete config\tls).' -ForegroundColor Gray
  exit 0
}

if ($Mode -eq 'TrustSystem2') {
  $candidate = $CertFile
  if ([string]::IsNullOrWhiteSpace($candidate)) {
    foreach ($tryPath in @(
      (Join-Path $PSScriptRoot 'pumpstation-system1-lan.cer'),
      (Join-Path ([Environment]::GetFolderPath('Desktop')) 'pumpstation-system1-lan.cer')
    )) {
      if (Test-Path -LiteralPath $tryPath -PathType Leaf) { $candidate = $tryPath; break }
    }
  }
  if ([string]::IsNullOrWhiteSpace($candidate) -or -not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
    $candidate = (Read-Host 'Enter full path to pumpstation-system1-lan.cer').Trim('"')
  }
  if ([string]::IsNullOrWhiteSpace($candidate) -or -not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
    throw 'Certificate file pumpstation-system1-lan.cer was not found.'
  }
  Import-RootCertificate $candidate
  Write-Host 'System 2 now trusts System 1 LAN HTTPS certificate.' -ForegroundColor Green
  Write-Host 'Open Pumpstation -> Alerts & Sync tab and set System 1 address to https://<System1-IP>:3443' -ForegroundColor Cyan
  exit 0
}
