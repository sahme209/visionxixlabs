<#
  V19 Runner for Windows.

  Runs a workspace's governed deploys on this Windows server, natively in Windows PowerShell 5.1 (no Docker),
  through the same four runner endpoints as the Linux runner (/api/hosting/agent/ci/claim|report|source). It only
  makes outbound HTTPS connections; no port is opened. V19 decides everything before a deploy reaches it: the
  gates, the approved commit, the steps (typed steps were checked by V19) and which V19 Secrets it receives.

  A Windows runner takes deploys only ("os": "windows" processes). Test jobs and Agent runs stay on Linux runners.

  Install once with install.ps1 (a start-up task running as LocalSystem, because deploy steps manage IIS and
  services). Files: %ProgramData%\V19\runner (credential readable by SYSTEM and Administrators only).

    v19-runner.ps1 -Url https://visionxixlabs.com -EnrollmentToken <one-time token>   # first start: enroll
    v19-runner.ps1                                                                     # afterwards
#>
param(
  [string]$Url = $env:V19_URL,
  [string]$EnrollmentToken = $env:V19_ENROLLMENT_TOKEN,
  [string]$DataDir = $(if ($env:V19_RUNNER_DATA) { $env:V19_RUNNER_DATA } else { Join-Path $env:ProgramData 'V19\runner' }),
  [switch]$EnrollOnly,
  # Tests: stop when V19 has no more work instead of waiting for it.
  [switch]$ExitWhenIdle
)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$VERSION = '0.1.0'
$JOB_RE = '^dpl_[A-Za-z0-9]{8,40}$'
$MAX_SOURCE_BYTES = 500MB
$ModulePath = Join-Path $PSScriptRoot 'V19Deploy.psm1'

function Log([string]$Text) { Write-Host "$(Get-Date -Format 's') $Text" }

# ---------- where V19 is ----------

function Test-Loopback([Uri]$u) { $u.Host -eq '127.0.0.1' -or $u.Host -eq 'localhost' -or $u.Host -eq '[::1]' }

$configFile = Join-Path $DataDir 'config.json'
if (-not $Url -and (Test-Path -LiteralPath $configFile)) { $Url = (Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json).url }
if (-not $Url) { throw 'No V19 address. Run install.ps1 -Url <address> -EnrollmentToken <token>.' }
$V19 = [Uri]$Url.TrimEnd('/')
# https only, except a V19 on this same machine (tests).
if ($V19.Scheme -ne 'https' -and -not ($V19.Scheme -eq 'http' -and (Test-Loopback $V19))) { throw "V19 must be reached over https ($Url)." }
$V19Base = $V19.GetLeftPart([UriPartial]::Authority)

function Invoke-V19 {
  param([string]$Method, [string]$Path, $Body, [string]$Credential, [int]$TimeoutSec = 30)
  $headers = @{ 'User-Agent' = "v19-windows-runner/$VERSION" }
  if ($Credential) { $headers.Authorization = "Bearer $Credential" }
  $params = @{ Method = $Method; Uri = "$V19Base$Path"; Headers = $headers; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
  if ($null -ne $Body) { $params.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 8 -Compress)); $params.ContentType = 'application/json; charset=utf-8' }
  try { $res = Invoke-WebRequest @params }
  catch [Net.WebException] {
    $response = $_.Exception.Response
    if (-not $response) { throw "v19 $($Path.Split('?')[0]) $($_.Exception.Message)" }
    $text = (New-Object IO.StreamReader($response.GetResponseStream())).ReadToEnd()
    $err = try { [string]($text | ConvertFrom-Json).error } catch { '' }
    throw "v19 $($Path.Split('?')[0]) $([int]$response.StatusCode) $err"
  }
  $json = [Text.Encoding]::UTF8.GetString($res.RawContentStream.ToArray()) | ConvertFrom-Json
  if (-not $json.ok) { throw "v19 $($Path.Split('?')[0]) $($json.error)" }
  $json.data
}

# ---------- this server ----------

function Get-Facts {
  $os = Get-CimInstance Win32_OperatingSystem
  $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($env:SystemDrive)'"
  $caption = ($os.Caption -replace '[^A-Za-z0-9 ._()/-]', '').Trim()
  @{
    os = "$caption $($os.Version)".Substring(0, [Math]::Min(80, "$caption $($os.Version)".Length))
    architecture = ($(if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }))
    agentVersion = $VERSION
    memoryMb = [int]($os.TotalVisibleMemorySize / 1024)
    diskFreeMb = [int]($disk.FreeSpace / 1MB)
    uptimeSeconds = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds
  }
}

function Protect-File([string]$Path) {
  # SYSTEM and Administrators only, nothing inherited.
  $acl = New-Object Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($who in @('NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators')) {
    $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($who, 'FullControl', 'Allow')))
  }
  Set-Acl -LiteralPath $Path -AclObject $acl
}

function Get-RunnerCredential {
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
  $file = Join-Path $DataDir 'credential'
  if (Test-Path -LiteralPath $file) { return (Get-Content -LiteralPath $file -Raw).Trim() }
  if (-not $EnrollmentToken) { throw 'No credential yet and no enrollment token. Create a server in V19 (cockpit Runners), then run install.ps1 with its one-time token.' }
  $data = Invoke-V19 -Method POST -Path '/api/hosting/agent/enroll' -Body @{ token = $EnrollmentToken; facts = (Get-Facts) }
  Set-Content -LiteralPath $file -Value $data.credential -NoNewline -Encoding ASCII
  Protect-File $file
  @{ url = $V19Base } | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8
  Log "enrolled as server $($data.serverId)"
  $data.credential
}

# ---------- one deploy ----------

function New-Masker($Secrets) {
  $values = @($Secrets | ForEach-Object { [string]$_[1] } | Where-Object { $_.Length -ge 4 } | Sort-Object Length -Descending)
  { param([string]$line) foreach ($v in $values) { $line = $line.Replace($v, '***') }; $line }.GetNewClosure()
}

# New text appended to a file since the last read, shared with the writing process.
function Read-NewText([string]$Path, [ref]$Offset) {
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  $fs = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite')
  try {
    if ($fs.Length -le $Offset.Value) { return '' }
    $fs.Seek($Offset.Value, 'Begin') | Out-Null
    $buf = New-Object byte[] ([Math]::Min(1MB, $fs.Length - $Offset.Value))
    $n = $fs.Read($buf, 0, $buf.Length)
    $Offset.Value += $n
    [Text.Encoding]::UTF8.GetString($buf, 0, $n)
  } finally { $fs.Dispose() }
}

function Stop-Tree([int]$ProcessId) { & taskkill.exe /T /F /PID $ProcessId 2>&1 | Out-Null }

function Invoke-Deploy($Job, [string]$Credential) {
  $id = [string]$Job.jobId
  $pipeline = $Job.pipeline
  $steps = @($pipeline.steps)
  $reports = New-Object 'System.Collections.Generic.List[object]'
  foreach ($s in $steps) { $reports.Add(@{ status = 'skipped'; durationMs = $null }) }
  $script:pending = New-Object Text.StringBuilder
  $secretPairs = New-Object 'System.Collections.Generic.List[object]'
  if ($Job.PSObject.Properties['secrets'] -and $Job.secrets) { foreach ($pair in $Job.secrets) { $secretPairs.Add(@([string]$pair[0], [string]$pair[1])) } }
  $mask = New-Masker $secretPairs
  $say = { param([string]$t) [void]$script:pending.AppendLine((& $mask $t)); if ($script:pending.Length -gt 512KB) { $script:pending.Remove(0, $script:pending.Length - 512KB) | Out-Null } }
  $stepIndex = -1
  $send = {
    param($done)
    $text = $script:pending.ToString(); [void]$script:pending.Clear()
    $count = [Math]::Max(0, $stepIndex + 1)
    $body = @{ jobId = $id; log = $text; steps = @($reports | Select-Object -First $count) }
    if ($done) { $body.done = $done }
    try { Invoke-V19 -Method POST -Path '/api/hosting/agent/ci/report' -Body $body -Credential $Credential }
    catch { [void]$script:pending.Insert(0, $text); Log "deploy ${id}: report failed ($($_.Exception.Message))"; @{ error = $_.Exception.Message } }
  }
  $finish = {
    param([string]$status, $exitCode, $reason)
    for ($attempt = 0; $attempt -lt 5; $attempt++) {
      $answer = & $send @{ status = $status; exitCode = $exitCode; reason = $reason }
      if (-not ($answer -is [hashtable] -and $answer.error) -or $answer.error -match 'job_not_found') { break }
      Start-Sleep -Seconds (2 * ($attempt + 1))
    }
    Log "deploy ${id}: $status"
  }

  $work = Join-Path $DataDir "work\$($id -replace '[^A-Za-z0-9_]', '')"
  $envSet = $null
  try {
    if ($id -notmatch $JOB_RE) { return & $finish 'failed' $null 'windows_runner_takes_deploys_only' }
    if (-not ($pipeline.PSObject.Properties['os'] -and $pipeline.os -eq 'windows') -or $steps.Count -eq 0) { return & $finish 'failed' $null 'pipeline_refused_by_runner' }
    & $say "##v19 V19 Runner for Windows $VERSION on $((Get-Facts).os)"
    $source = Invoke-V19 -Method GET -Path "/api/hosting/agent/ci/source?job=$([Uri]::EscapeDataString($id))" -Credential $Credential
    $srcUrl = [Uri]([string]$source.url)
    $sameLocal = (Test-Loopback $V19) -and $srcUrl.GetLeftPart([UriPartial]::Authority) -eq $V19Base
    if ($srcUrl.Scheme -ne 'https' -and -not $sameLocal) { return & $finish 'failed' $null 'source_unavailable' }
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
    New-Item -ItemType Directory -Path "$work\src" -Force | Out-Null
    $tarball = Join-Path $work 'source.tar.gz'
    $started = Get-Date
    Invoke-WebRequest -Uri $srcUrl -OutFile $tarball -UseBasicParsing -TimeoutSec 180
    $size = (Get-Item -LiteralPath $tarball).Length
    if ($size -gt $MAX_SOURCE_BYTES) { return & $finish 'failed' $null 'source_too_large' }
    & "$env:SystemRoot\System32\tar.exe" -xzf $tarball -C "$work\src" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { return & $finish 'failed' $null 'source_unpack_failed' }
    $top = @(Get-ChildItem -LiteralPath "$work\src" -Directory)
    $root = if ($top.Count -eq 1 -and @(Get-ChildItem -LiteralPath "$work\src" -File).Count -eq 0) { $top[0].FullName } else { "$work\src" }
    & $say "##v19 commit $(([string]$Job.commitSha).Substring(0, 12)) downloaded ($([Math]::Round($size / 1MB, 1)) MB) in $([int]((Get-Date) - $started).TotalSeconds)s"
    if ($pipeline.PSObject.Properties['secrets'] -and @($pipeline.secrets).Count) { & $say "##v19 V19 Secrets: $(if ($secretPairs.Count) { ($secretPairs | ForEach-Object { $_[0] }) -join ', ' } else { 'none given' })" }

    # Environment for the steps: the process's env (with the environment's variables and V19's facts), then secrets.
    $envSet = @{ CI = 'true'; V19_JOB = $id; STEP_COUNT = [string]$steps.Count }
    if ($pipeline.PSObject.Properties['env'] -and $pipeline.env) { foreach ($p in $pipeline.env.PSObject.Properties) { if ($p.Name -match '^[A-Z][A-Z0-9_]{0,63}$') { $envSet[$p.Name] = [string]$p.Value } } }
    foreach ($pair in $secretPairs) { if ($pair[0] -match '^[A-Z][A-Z0-9_]{0,63}$') { $envSet[$pair[0]] = $pair[1] } }
    foreach ($k in $envSet.Keys) { [Environment]::SetEnvironmentVariable($k, $envSet[$k], 'Process') }

    $deadline = $started.AddMinutes([int]$pipeline.timeoutMinutes + 2)
    $cancelled = $false; $lastSend = Get-Date
    $quotedRoot = $root.Replace("'", "''"); $quotedModule = $ModulePath.Replace("'", "''")
    for ($i = 0; $i -lt $steps.Count; $i++) {
      $step = $steps[$i]
      $stepIndex = $i
      $reports[$i] = @{ status = 'running'; durationMs = $null }
      & $say "##v19 $([char]0x25B6) $($step.name)"
      $file = Join-Path $work "step-$i.ps1"
      $wrapper = @"
`$ErrorActionPreference = 'Stop'
`$ProgressPreference = 'SilentlyContinue'
Import-Module '$quotedModule' -DisableNameChecking
Set-Location -LiteralPath '$quotedRoot'
$($step.run)
if ((Test-Path -LiteralPath variable:\LASTEXITCODE) -and `$LASTEXITCODE -ne 0) { exit `$LASTEXITCODE }
exit 0
"@
      [IO.File]::WriteAllText($file, $wrapper, (New-Object Text.UTF8Encoding($true)))
      $out = Join-Path $work "step-$i.out"; $err = Join-Path $work "step-$i.err"
      $stepStarted = Get-Date
      $proc = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', "`"$file`"") -WorkingDirectory $root -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
      $null = $proc.Handle  # keeps the exit code readable after the process ends
      $outAt = 0L; $errAt = 0L; $carry = ''
      $stepDeadline = $stepStarted.AddMinutes([Math]::Max(1, [Math]::Min(60, [int]$step.timeoutMinutes)))
      $stepTimedOut = $false
      while ($true) {
        $exited = $proc.WaitForExit(500)
        $chunk = $carry + (Read-NewText $out ([ref]$outAt)) + (Read-NewText $err ([ref]$errAt))
        # Whole lines only; a line still being written waits for the next read.
        $lines = @($chunk -split "`r?`n")
        if ($exited) { $carry = '' } else { $carry = $lines[-1]; $lines = @($lines | Select-Object -First ($lines.Count - 1)) }
        foreach ($line in $lines) {
          if ($line -eq '') { continue }
          if ($line.Length -gt 4000) { $line = $line.Substring(0, 4000) + '...' }
          & $say $line
        }
        if ($exited) { break }
        $now = Get-Date
        if (-not $stepTimedOut -and ($now -gt $stepDeadline -or $now -gt $deadline)) { $stepTimedOut = $true; & $say "##v19 $($step.name) ran past its time limit"; Stop-Tree $proc.Id; continue }
        if (($now - $lastSend).TotalSeconds -ge 3) {
          $lastSend = $now
          $answer = & $send $null
          if ($answer -and -not ($answer -is [hashtable]) -and $answer.PSObject.Properties['cancel'] -and $answer.cancel -and -not $cancelled) { $cancelled = $true; & $say '##v19 cancelled in V19'; Stop-Tree $proc.Id }
        }
      }
      $rc = if ($stepTimedOut) { 124 } elseif ($cancelled) { 130 } else { [int]$proc.ExitCode }
      $ms = [int]((Get-Date) - $stepStarted).TotalMilliseconds
      $reports[$i] = @{ status = $(if ($rc -eq 0) { 'succeeded' } elseif ($rc -eq 124) { 'timed_out' } else { 'failed' }); durationMs = $ms }
      & $say "##v19 $(if ($rc -eq 0) { [char]0x2713 } else { [char]0x2717 }) $($step.name) ($([int]($ms / 1000))s$(if ($rc) { ", exit $rc" }))"
      if ($rc -ne 0) {
        $status = if ($cancelled) { 'cancelled' } elseif ($rc -eq 124) { 'timed_out' } else { 'failed' }
        return & $finish $status $rc $null
      }
    }
    & $finish 'succeeded' 0 $null
  } catch {
    & $say "##v19 runner error: $(([string]$_.Exception.Message).Substring(0, [Math]::Min(300, ([string]$_.Exception.Message).Length)))"
    & $finish 'failed' $null 'runner_error'
  } finally {
    if ($envSet) { foreach ($k in $envSet.Keys) { [Environment]::SetEnvironmentVariable($k, $null, 'Process') } }
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

# ---------- main loop ----------

$credential = Get-RunnerCredential
if ($EnrollOnly) { exit 0 }
Log "V19 Runner for Windows $VERSION, talking to $V19Base"
$lastFacts = [DateTime]::MinValue
while ($true) {
  try {
    if (((Get-Date) - $lastFacts).TotalSeconds -ge 60) {
      Invoke-V19 -Method POST -Path '/api/hosting/agent/report' -Body @{ facts = (Get-Facts) } -Credential $credential | Out-Null
      $lastFacts = Get-Date
    }
    $claim = Invoke-V19 -Method POST -Path '/api/hosting/agent/ci/claim' -Body @{} -Credential $credential
    if ($claim.job) {
      Log "deploy $($claim.job.jobId): $($claim.job.repository)@$(([string]$claim.job.commitSha).Substring(0, 12))"
      Invoke-Deploy $claim.job $credential
      continue
    }
    if ($ExitWhenIdle) { Log 'no more work'; exit 0 }
  } catch {
    if ($_.Exception.Message -match 'agent_credential_invalid') { Log 'This server was removed or revoked in V19. Stopping.'; exit 2 }
    Log "runner: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds 10
}
