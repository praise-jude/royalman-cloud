' Starts the Royalman Cloud supervisor with no visible window (used by the "Royalman Cloud" scheduled task).
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run """node"" """ & dir & "\supervisor.mjs""", 0, False
