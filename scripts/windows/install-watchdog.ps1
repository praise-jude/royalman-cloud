# Watchdog: every 5 minutes while you are signed in, starts the Royalman Cloud supervisor again if it has stopped
# (maintenance.mjs --watchdog; it does nothing when the supervisor is running). No administrator rights needed.
# maintenance.mjs reinstalls this task by itself if it goes missing (unless switched off in the dashboard).
# To undo: Unregister-ScheduledTask -TaskName "Royalman Cloud (watchdog)"
$launcher = Join-Path $PSScriptRoot "watchdog.vbs"   # runs maintenance.mjs --watchdog with no console window
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$launcher`"" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)).Repetition
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "Royalman Cloud (watchdog)" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Starts the Royalman Cloud supervisor again if it stops (scripts/windows/maintenance.mjs --watchdog)" -Force | Out-Null
Start-ScheduledTask -TaskName "Royalman Cloud (watchdog)"
"Watchdog installed: checks every 5 minutes that Royalman Cloud's supervisor is running."
