' Runs the watchdog check (maintenance.mjs --watchdog) with no visible window (used by the "Royalman Cloud (watchdog)" task).
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run """node"" """ & dir & "\maintenance.mjs"" --watchdog", 0, False
