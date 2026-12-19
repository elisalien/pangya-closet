' Runs launch.ps1 with no console window. Used by the shortcuts from install_shortcut.ps1.
' Arguments are passed through (for example -Spout).
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
args = ""
For Each a In WScript.Arguments
    args = args & " " & a
Next
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\launch.ps1""" & args
CreateObject("WScript.Shell").Run cmd, 0, False
