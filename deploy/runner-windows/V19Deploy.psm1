# V19 Runner for Windows: the deploy step library.
#
# `.v19/deploy.json` typed steps (iis_app_pool, iis_site, windows_service, http_check) are checked by V19 before
# anything runs (lib/runnerDeploy/windowsSteps.ts) and arrive as one call into this module with the settings as
# base64 JSON, so no value is ever pasted into script text. Plain "run" steps can call these functions too.
#
# Releases: every site or service deploy copies its folder of the commit into a new release folder
#   %ProgramData%\V19\apps\<site-name|service-name>\releases\<execution>
# and switches the site or service to it. The release before stays on disk (keepReleases), so when the new
# release fails its check the step switches back by itself, and a V19 rollback redeploys the earlier commit.
# Windows PowerShell 5.1, no extra modules beyond IIS's own WebAdministration.

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'

function Write-V19 { param([string]$Text) [Console]::Out.WriteLine("##v19 $Text") }
function Set-V19Output { param([string]$Name, [string]$Value) [Console]::Out.WriteLine("##v19[set-output name=$Name]$Value") }

function ConvertFrom-V19Spec {
  param([Parameter(Mandatory)][string]$Spec)
  if ($Spec -notmatch '^[A-Za-z0-9+/=]+$') { throw 'The step settings are not in the form V19 sends.' }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Spec)) | ConvertFrom-Json
}

function Get-V19AppsRoot {
  if ($env:V19_APPS_ROOT) { return $env:V19_APPS_ROOT }
  Join-Path $env:ProgramData 'V19\apps'
}

# A folder of the commit, checked to stay inside the commit (V19 already refused "..", this is the second lock).
function Resolve-V19Source {
  param([string]$Relative)
  $root = (Get-Location).ProviderPath.TrimEnd('\')
  $full = if ($Relative -eq '.') { $root } else { [IO.Path]::GetFullPath((Join-Path $root $Relative)) }
  if ($full -ne $root -and -not $full.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)) { throw "The folder $Relative is outside this commit." }
  if (-not (Test-Path -LiteralPath $full -PathType Container)) { throw "The folder $Relative is not in this commit (was the build step run?)." }
  $full
}

function Get-V19ReleaseId {
  $id = (([string]$env:V19_EXECUTION) -replace '[^A-Za-z0-9_-]', '')
  if (-not $id) { $id = Get-Date -Format 'yyyyMMddHHmmss' }
  if ($id.Length -gt 48) { $id = $id.Substring(0, 48) }
  $id
}

function New-V19Release {
  param([string]$App, [string]$Source)
  $dir = Join-Path (Join-Path (Join-Path (Get-V19AppsRoot) $App) 'releases') (Get-V19ReleaseId)
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Copy-Item -Path (Join-Path $Source '*') -Destination $dir -Recurse -Force
  $count = @(Get-ChildItem -LiteralPath $dir -Recurse -File).Count
  Write-V19 "release $(Split-Path $dir -Leaf): $count files in $dir"
  $dir
}

# Keep the newest releases, and never the one in use or the one before it.
function Remove-V19OldReleases {
  param([string]$App, [int]$Keep, [string[]]$InUse)
  $dir = Join-Path (Join-Path (Get-V19AppsRoot) $App) 'releases'
  if (-not (Test-Path -LiteralPath $dir)) { return }
  $all = @(Get-ChildItem -LiteralPath $dir -Directory | Sort-Object CreationTimeUtc -Descending)
  $keepers = @($all | Select-Object -First $Keep | ForEach-Object { $_.FullName }) + @($InUse | Where-Object { $_ })
  foreach ($r in $all) {
    if ($keepers -notcontains $r.FullName) {
      Remove-Item -LiteralPath $r.FullName -Recurse -Force -ErrorAction SilentlyContinue
      Write-V19 "removed old release $($r.Name)"
    }
  }
}

function Test-V19Address {
  param([string]$Url, [int]$Status, [int]$TimeoutSeconds, [string]$Contains, [string]$HostHeader)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $last = 'no answer'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  do {
    try {
      $req = [Net.HttpWebRequest]::Create($Url)
      $req.Timeout = 10000; $req.AllowAutoRedirect = $false
      if ($HostHeader) { $req.Host = $HostHeader }
      if ($Url.StartsWith('https://localhost', [StringComparison]::OrdinalIgnoreCase)) { $req.ServerCertificateValidationCallback = { $true } }
      try { $res = $req.GetResponse() } catch [Net.WebException] { if ($_.Exception.Response) { $res = $_.Exception.Response } else { throw } }
      $code = [int]$res.StatusCode
      $reader = New-Object IO.StreamReader($res.GetResponseStream())
      $body = $reader.ReadToEnd(); $reader.Close(); $res.Close()
      if ($code -eq $Status -and (-not $Contains -or $body.Contains($Contains))) { Write-V19 "$Url answered $code"; return $true }
      $last = if ($code -ne $Status) { "status $code, expected $Status" } else { "status $code but the answer does not contain the expected text" }
    } catch { $last = $_.Exception.Message }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $deadline)
  Write-V19 "$Url did not pass within $TimeoutSeconds s: $last"
  return $false
}

function Invoke-V19HttpCheck {
  param([Parameter(Mandatory)][string]$Spec)
  $s = ConvertFrom-V19Spec $Spec
  $contains = if ($s.contains) { [string]$s.contains } else { $null }
  if (-not (Test-V19Address -Url $s.url -Status $s.status -TimeoutSeconds $s.timeoutSeconds -Contains $contains)) { throw "The check of $($s.url) did not pass." }
}

function Invoke-V19AppPool {
  param([Parameter(Mandatory)][string]$Spec)
  $s = ConvertFrom-V19Spec $Spec
  Import-Module WebAdministration
  $path = "IIS:\AppPools\$($s.name)"
  if (Test-Path -LiteralPath $path) { Write-V19 "updating application pool $($s.name)" } else { New-WebAppPool -Name $s.name | Out-Null; Write-V19 "created application pool $($s.name)" }
  Set-ItemProperty -LiteralPath $path -Name managedRuntimeVersion -Value $(if ($s.runtime -eq 'none') { '' } else { $s.runtime })
  Set-ItemProperty -LiteralPath $path -Name managedPipelineMode -Value $(if ($s.pipeline -eq 'classic') { 'Classic' } else { 'Integrated' })
  Set-ItemProperty -LiteralPath $path -Name startMode -Value $s.startMode
  Set-ItemProperty -LiteralPath $path -Name processModel.idleTimeout -Value ([TimeSpan]::FromMinutes($s.idleTimeoutMinutes))
  $builtIn = @{ ApplicationPoolIdentity = 4; NetworkService = 2; LocalService = 1 }
  if ($builtIn.ContainsKey($s.identity)) {
    Set-ItemProperty -LiteralPath $path -Name processModel -Value @{ identityType = $builtIn[$s.identity]; userName = ''; password = '' }
  } else {
    # Group managed service account: Windows holds its password, so V19 never stores one.
    Set-ItemProperty -LiteralPath $path -Name processModel -Value @{ identityType = 3; userName = $s.identity; password = '' }
  }
  Write-V19 "identity $($s.identity), runtime $($s.runtime), $($s.pipeline) pipeline, $($s.startMode)"
  if ((Get-WebAppPoolState -Name $s.name).Value -ne 'Started') { Start-WebAppPool -Name $s.name }
  elseif ($s.recycle) { Restart-WebAppPool -Name $s.name; Write-V19 'recycled' }
}

function Invoke-V19IisSite {
  param([Parameter(Mandatory)][string]$Spec)
  $s = ConvertFrom-V19Spec $Spec
  Import-Module WebAdministration
  $source = Resolve-V19Source $s.source
  $app = "site-$($s.site -replace '[^A-Za-z0-9_.-]', '_')"
  $release = New-V19Release -App $app -Source $source
  $path = "IIS:\Sites\$($s.site)"
  $previous = $null
  $bindings = @(foreach ($b in $s.bindings) { @{ protocol = $b.protocol; bindingInformation = "*:$($b.port):$(if ($b.host) { $b.host } else { '' })" } })
  if (Test-Path -LiteralPath $path) {
    $previous = (Get-Item -LiteralPath $path).physicalPath
    Set-ItemProperty -LiteralPath $path -Name physicalPath -Value $release
    Write-V19 "site $($s.site) switched to the new release (was $previous)"
  } else {
    New-Item -Path $path -PhysicalPath $release -Bindings $bindings[0] | Out-Null
    Write-V19 "created site $($s.site)"
  }
  Set-ItemProperty -LiteralPath $path -Name bindings -Value $bindings
  foreach ($b in @($s.bindings | Where-Object { $_.protocol -eq 'https' })) {
    $hostName = if ($b.host) { $b.host } else { '' }
    $binding = Get-WebBinding -Name $s.site -Protocol https -Port $b.port -HostHeader $hostName
    if ($hostName) { Set-WebConfigurationProperty -PSPath 'IIS:\' -Filter "system.applicationHost/sites/site[@name='$($s.site)']/bindings/binding[@protocol='https' and @bindingInformation='*:$($b.port):$hostName']" -Name sslFlags -Value 1 }
    $binding.AddSslCertificate($b.certificateThumbprint, 'My')
  }
  Write-V19 "bindings: $(($bindings | ForEach-Object { "$($_.protocol) $($_.bindingInformation)" }) -join ', ')"
  if ($s.appPool) { Set-ItemProperty -LiteralPath $path -Name applicationPool -Value $s.appPool }
  if ((Get-WebsiteState -Name $s.site).Value -ne 'Started') { Start-Website -Name $s.site }
  if ($s.check) {
    $b = @($s.bindings | Where-Object { $_.protocol -eq 'http' }) + @($s.bindings) | Select-Object -First 1
    $url = "$($b.protocol)://localhost:$($b.port)$($s.check.path)"
    $contains = if ($s.check.contains) { [string]$s.check.contains } else { $null }
    if (-not (Test-V19Address -Url $url -Status $s.check.status -TimeoutSeconds $s.check.timeoutSeconds -Contains $contains -HostHeader $b.host)) {
      if ($previous) {
        Set-ItemProperty -LiteralPath $path -Name physicalPath -Value $previous
        Write-V19 "the new release failed its check, so site $($s.site) is back on the release before ($previous)"
      } else {
        Stop-Website -Name $s.site
        Write-V19 "the new release failed its check and there is no release before it, so site $($s.site) is stopped"
      }
      throw "Site $($s.site) did not pass its check."
    }
  }
  Set-V19Output -Name 'site_release' -Value $release
  Remove-V19OldReleases -App $app -Keep $s.keepReleases -InUse @($release, $previous)
}

function Wait-V19ServiceStatus {
  param([string]$Name, [string]$Status, [int]$Seconds)
  try { (Get-Service -Name $Name).WaitForStatus($Status, [TimeSpan]::FromSeconds($Seconds)); return $true } catch { return $false }
}

function Stop-V19Service {
  param([string]$Name, [int]$Seconds)
  $svc = Get-Service -Name $Name
  if ($svc.Status -eq 'Stopped') { return }
  Write-V19 "stopping service $Name (up to $Seconds s)"
  try { $svc.Stop() } catch { }
  if (-not (Wait-V19ServiceStatus -Name $Name -Status Stopped -Seconds $Seconds)) {
    $processId = (Get-CimInstance Win32_Service -Filter "Name='$Name'").ProcessId
    if ($processId) { Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue; Write-V19 "service $Name did not stop in time, so its process was ended" }
    Wait-V19ServiceStatus -Name $Name -Status Stopped -Seconds 15 | Out-Null
  }
}

function Set-V19ServiceConfig {
  param([string]$Name, [string]$PathName, [string]$Startup, [string]$Account)
  $svc = Get-CimInstance Win32_Service -Filter "Name='$Name'"
  $startName = switch ($Account) { 'LocalService' { 'NT AUTHORITY\LocalService' } 'NetworkService' { 'NT AUTHORITY\NetworkService' } 'LocalSystem' { 'LocalSystem' } default { $Account } }
  $mode = if ($Startup -eq 'manual') { 'Manual' } else { 'Automatic' }
  $change = @{ PathName = $PathName; StartMode = $mode; StartName = $startName }
  if ($startName -ne 'LocalSystem') { $change.StartPassword = '' }
  $result = Invoke-CimMethod -InputObject $svc -MethodName Change -Arguments $change
  if ($result.ReturnValue -ne 0) { throw "Windows refused the service settings (Win32_Service.Change returned $($result.ReturnValue))." }
  Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$Name" -Name DelayedAutostart -Value $(if ($Startup -eq 'delayed') { 1 } else { 0 }) -Type DWord
}

function Start-V19ServiceAndHold {
  param([string]$Name, [int]$Seconds)
  try { Start-Service -Name $Name -ErrorAction Stop } catch { Write-V19 "start failed: $($_.Exception.Message)"; return $false }
  if (-not (Wait-V19ServiceStatus -Name $Name -Status Running -Seconds $Seconds)) { return $false }
  # A service that crashes right after starting is not running: look again a few seconds later.
  Start-Sleep -Seconds 5
  (Get-Service -Name $Name).Status -eq 'Running'
}

function Invoke-V19Service {
  param([Parameter(Mandatory)][string]$Spec)
  $s = ConvertFrom-V19Spec $Spec
  $source = Resolve-V19Source $s.source
  if (-not (Test-Path -LiteralPath (Join-Path $source $s.executable) -PathType Leaf)) { throw "$($s.executable) is not in $($s.source) (was the build step run?)." }
  $app = "service-$($s.name)"
  $release = New-V19Release -App $app -Source $source
  $exe = Join-Path $release $s.executable
  $pathName = "`"$exe`"" + $(if ($s.arguments) { " $($s.arguments)" } else { '' })
  $existing = Get-CimInstance Win32_Service -Filter "Name='$($s.name)'"
  $previous = $null
  if ($existing) {
    $previous = $existing.PathName
    Stop-V19Service -Name $s.name -Seconds $s.stopTimeoutSeconds
    Write-V19 "service $($s.name) switched to the new release (was $previous)"
  } else {
    New-Service -Name $s.name -BinaryPathName $pathName -DisplayName $s.displayName -StartupType Manual | Out-Null
    Write-V19 "created service $($s.name)"
  }
  Set-V19ServiceConfig -Name $s.name -PathName $pathName -Startup $s.startup -Account $s.account
  if (-not (Start-V19ServiceAndHold -Name $s.name -Seconds $s.startTimeoutSeconds)) {
    Stop-V19Service -Name $s.name -Seconds 15
    if ($previous) {
      Set-V19ServiceConfig -Name $s.name -PathName $previous -Startup $s.startup -Account $s.account
      $back = Start-V19ServiceAndHold -Name $s.name -Seconds $s.startTimeoutSeconds
      Write-V19 "the new release did not stay running, so service $($s.name) is back on the release before ($(if ($back) { 'running' } else { 'it did not start either' }))"
    } else {
      Write-V19 "the new release did not stay running and there is no release before it, so service $($s.name) is stopped"
    }
    throw "Service $($s.name) did not reach Running."
  }
  Write-V19 "service $($s.name) is running as $($s.account), startup $($s.startup)"
  Set-V19Output -Name 'service_release' -Value $release
  $previousDir = if ($previous -match '^"([^"]+)"') { Split-Path $Matches[1] -Parent } else { $null }
  Remove-V19OldReleases -App $app -Keep $s.keepReleases -InUse @($release, $previousDir)
}

Export-ModuleMember -Function Invoke-V19AppPool, Invoke-V19IisSite, Invoke-V19Service, Invoke-V19HttpCheck, Write-V19, Set-V19Output
