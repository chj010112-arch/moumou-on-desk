Set WshShell = CreateObject("WScript.Shell")
Set Env = WshShell.Environment("Process")
Env.Remove("ELECTRON_RUN_AS_NODE")
Dim baseDir
baseDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = baseDir
WshShell.Run """" & baseDir & "\node_modules\electron\dist\electron.exe"" """ & baseDir & """", 0, False
