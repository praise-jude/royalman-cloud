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
powercfg /change disk-timeout-ac 0
powercfg /hibernate off                                         # also disables Fast Startup's half-shutdown
powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP HYBRIDSLEEP 0
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 # laptop lid closed: do nothing
powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0 # USB selective suspend off
powercfg /setactive SCHEME_CURRENT

# Network adapters must not be switched off to save power ("Allow the computer to turn off this device" in Device Manager).
$nics = Get-NetAdapter -Physical | ForEach-Object { $_.PnPDeviceID }
Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable -ErrorAction SilentlyContinue |
  Where-Object { $id = $_.InstanceName; $nics | Where-Object { $id -like "$_*" } } |
  ForEach-Object { Set-CimInstance -InputObject $_ -Property @{ Enable = $false } }

"Royalman Cloud will now start at power-on as $User (task 'Royalman Cloud (boot)'); sleep on mains power is off."
