<#
  Install the V19 Runner for Windows (run once, as Administrator, in Windows PowerShell 5.1):

    .\install.ps1 -Url https://visionxixlabs.com -EnrollmentToken <one-time token from cockpit Runners>

  It copies the runner to %ProgramData%\V19\runner, enrolls this server with the one-time token (the token is not
  kept; the server's own credential is readable by SYSTEM and Administrators only) and registers the start-up task
  "V19 Runner", which runs as LocalSystem because deploy steps manage IIS and Windows services, and restarts it if
  it stops. Remove with: .\install.ps1 -Uninstall
#>
param(
  [string]$Url,
  [string]$EnrollmentToken,
  [switch]$Uninstall
)
$ErrorActionPreference = 'Stop'
$TaskName = 'V19 Runner'
$Dir = Join-Path $env:ProgramData 'V19\runner'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this as Administrator.' }

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $TaskName; Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }
  Write-Host "Removed the task. The server's credential and releases stay in $env:ProgramData\V19 until you delete them; revoke the server in V19 too."
  exit 0
}
if (-not $Url -or -not $EnrollmentToken) { throw 'Give -Url and -EnrollmentToken (cockpit Runners → Add a Windows server).' }

New-Item -ItemType Directory -Path $Dir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'v19-runner.ps1'), (Join-Path $PSScriptRoot 'V19Deploy.psm1') -Destination $Dir -Force

& "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Dir 'v19-runner.ps1') -Url $Url -EnrollmentToken $EnrollmentToken -EnrollOnly
if ($LASTEXITCODE -ne 0) { throw 'Enrollment failed (is the token still valid? It works once, within its hour).' }

$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Dir\v19-runner.ps1`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "V19 Runner for Windows is installed and running. Switch on deploys for this server in cockpit Runners, then point an environment at it."
