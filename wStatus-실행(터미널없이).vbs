Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "msedge.exe --app=http://localhost:3456 --window-size=540,620", 0, False
