# Makes Royalman Cloud start (hidden) every time you sign in to Windows, via a shortcut in your Startup folder.
# No administrator rights needed. To stop autostart, delete "Royalman Cloud.lnk" from:  shell:startup
$launcher = Join-Path $PSScriptRoot "start-hidden.vbs"   # runs supervisor.mjs with no console window
$startup = [Environment]::GetFolderPath("Startup")
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startup "Royalman Cloud.lnk"))
$lnk.TargetPath = "wscript.exe"
$lnk.Arguments = "`"$launcher`""
$lnk.WorkingDirectory = $PSScriptRoot
$lnk.Description = "Royalman Cloud live services + Cloudflare Tunnel"
$lnk.Save()
# Remove the older scheduled-task approach if present.
Unregister-ScheduledTask -TaskName "Royalman Cloud" -Confirm:$false -ErrorAction SilentlyContinue
"Royalman Cloud will now start automatically when $env:USERNAME signs in ($startup)."
