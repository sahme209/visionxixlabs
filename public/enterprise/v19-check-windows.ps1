<#
.SYNOPSIS
  V19 computer check for Windows. Read-only: it changes nothing.
.DESCRIPTION
  Says which V19 version is installed, which organization settings V19 will find (Group Policy / Intune
  registry values and the policy.json file), and whether those settings will lock the app: two sources,
  an unknown setting or a wrong value. Works as an Intune remediation detection script.
  Exit 0 = fine, 1 = V19 will lock, 2 = V19 is not installed.
  The check mirrors the app's rules but the app has the last word: Settings > General shows what it loaded.
#>
param(
  [string]$Path = (Join-Path $env:ProgramData "VisionXIXLabs\V19\policy.json"),
  [string]$RegistryKey = "HKLM:\SOFTWARE\Policies\VisionXIXLabs\V19"
)
$ErrorActionPreference = "Stop"
$problems = New-Object System.Collections.Generic.List[string]
$known = @("managedBy", "allowedWorkspaceIds", "updateNotices", "companySignIn", "serverUrl")
$idPattern = '^[A-Za-z0-9_-]{1,64}$'
$urlPattern = '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$'

$keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
$app = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'V19' } | Select-Object -First 1
$store = $null
try { $store = Get-AppxPackage -Name '*V19Studio*' -ErrorAction Stop | Select-Object -First 1 } catch { $store = $null }
$version = if ($app) { $app.DisplayVersion } elseif ($store) { "$($store.Version) (Microsoft Store)" } else { $null }
Write-Output ("V19 version: " + $(if ($version) { $version } else { "not installed" }))

$sources = 0
# Group Policy / Intune values
if (Test-Path $RegistryKey) {
  $key = Get-Item $RegistryKey
  $names = @($key.GetValueNames() | Where-Object { $_ -ne "" })
  if ($names.Count -gt 0) {
    $sources++
    if ($names.Count -gt 32) { $problems.Add("Group Policy: more than 32 values") }
    foreach ($name in $names) {
      $kind = $key.GetValueKind($name); $value = $key.GetValue($name)
      switch ($name.ToLowerInvariant()) {
        "managedby" { if ($kind -ne "String" -or -not "$value".Trim() -or "$value".Length -gt 80) { $problems.Add("Group Policy: ManagedBy must be text of 1 to 80 characters") } }
        "serverurl" { if ($kind -ne "String" -or "$value" -notmatch $urlPattern) { $problems.Add("Group Policy: ServerUrl must be https://host or https://host:port") } }
        "allowedworkspaceids" {
          $ids = if ($kind -eq "MultiString") { @($value) } elseif ($kind -eq "String") { @("$value" -split '[,;\s]+') } else { $null }
          $ids = @($ids | Where-Object { $_ })
          if ($null -eq $ids -or $ids.Count -lt 1 -or $ids.Count -gt 50 -or @($ids | Where-Object { $_ -notmatch $idPattern }).Count -gt 0) { $problems.Add("Group Policy: AllowedWorkspaceIds must be 1 to 50 workspace IDs") }
        }
        { $_ -in "updatenotices", "companysignin" } { if ($kind -ne "DWord" -or [int64]$value -notin 0, 1) { $problems.Add("Group Policy: $name must be 1 or 0") } }
        default { $problems.Add("Group Policy: V19 does not know the value '$name'") }
      }
    }
    Write-Output "Group Policy / Intune: settings found ($($names.Count)) at $RegistryKey"
  } else { Write-Output "Group Policy / Intune: key present, no values" }
} else { Write-Output "Group Policy / Intune: none" }

# Settings file
if (Test-Path -LiteralPath $Path) {
  $sources++
  try {
    if ((Get-Item -LiteralPath $Path).Length -gt 65536) { throw "larger than 64 KB" }
    $json = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    if ($null -eq $json -or $json -isnot [pscustomobject]) { throw "not a JSON object" }
    $props = @($json.PSObject.Properties)
    foreach ($p in $props) {
      $v = $p.Value
      switch -CaseSensitive ($p.Name) {
        "managedBy" { if ($v -isnot [string] -or -not $v.Trim() -or $v.Length -gt 80) { $problems.Add("settings file: managedBy must be text of 1 to 80 characters") } }
        "serverUrl" { if ($v -isnot [string] -or $v -notmatch $urlPattern) { $problems.Add("settings file: serverUrl must be https://host or https://host:port") } }
        "allowedWorkspaceIds" {
          $ids = @($v)
          if ($v -is [string] -or $ids.Count -lt 1 -or $ids.Count -gt 50 -or @($ids | Where-Object { $_ -isnot [string] -or $_ -notmatch $idPattern }).Count -gt 0) { $problems.Add("settings file: allowedWorkspaceIds must be a list of 1 to 50 workspace IDs") }
        }
        { $_ -cin "updateNotices", "companySignIn" } { if ($v -isnot [bool]) { $problems.Add("settings file: $($p.Name) must be true or false") } }
        default { $problems.Add("settings file: V19 does not know the setting '$($p.Name)'") }
      }
    }
    Write-Output "Settings file: settings found ($($props.Count)) at $Path"
  } catch { $problems.Add("settings file $Path cannot be used: $($_.Exception.Message)") }
} else { Write-Output "Settings file: none at $Path" }

if ($sources -gt 1) { $problems.Add("two settings sources on this computer (Group Policy and the settings file). Remove one; V19 locks when it finds two") }
foreach ($p in $problems) { Write-Output "PROBLEM: $p" }
if ($problems.Count -gt 0) { Write-Output "RESULT: V19 will lock: $($problems[0])"; exit 1 }
if (-not $version) { Write-Output "RESULT: V19 is not installed"; exit 2 }
if ($sources -eq 0) { Write-Output "RESULT: OK: V19 $version, no organization settings"; exit 0 }
Write-Output "RESULT: OK: V19 $version, organization settings look valid"; exit 0
