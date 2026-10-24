# Makes Royalman Cloud start when the PC powers on — no one needs to sign in (power cuts, Windows Update restarts).
# Needs administrator rights (one Windows prompt). Run from a normal PowerShell:
#   Start-Process powershell -Verb RunAs -ArgumentList "-ExecutionPolicy Bypass -File `"$PWD\scripts\windows\install-boot-task.ps1`" -User $env:USERDOMAIN\$env:USERNAME"
# The task runs the supervisor as that user without storing their password ("S4U"); the Startup shortcut from
# install-autostart.ps1 can stay as a fallback — only one supervisor ever runs. Also stops the PC sleeping on mains power.
# To undo: Unregister-ScheduledTask -TaskName "Royalman Cloud (boot)"
param([Parameter(Mandatory = $true)][string]$User)

$node = (Get-Command node -ErrorAction Stop).Source
$supervisor = Join-Path $PSScriptRoot "supervisor.mjs"
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$supervisor`"" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId $User -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Royalman Cloud (boot)" -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description "Royalman Cloud live services + Cloudflare Tunnel, started at power-on (scripts/windows/supervisor.mjs)" -Force | Out-Null

# A server must not sleep or hibernate while plugged in (the screen may still turn off).
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0

"Royalman Cloud will now start at power-on as $User (task 'Royalman Cloud (boot)'); sleep on mains power is off."
