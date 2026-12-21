# Create a "Pangya Closet (rebuild)" shortcut on the Desktop: it runs tools\rebuild_app.cmd, which
# copies the local viewer into the desktop app (tools\build_app.py) and starts the app.
#
#   powershell -ExecutionPolicy Bypass -File tools\install_rebuild_shortcut.ps1
#
# Run it again after moving the project folder.

$root  = Split-Path -Parent $PSScriptRoot
$cmd   = Join-Path $root 'tools\rebuild_app.cmd'
$icon  = Join-Path $root 'viewer\app.ico'
$shell = New-Object -ComObject WScript.Shell

$path = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Pangya Closet (rebuild).lnk'
$lnk = $shell.CreateShortcut($path)
$lnk.TargetPath       = "$env:WINDIR\System32\cmd.exe"
$lnk.Arguments        = "/c `"$cmd`""
$lnk.WorkingDirectory = Join-Path $root 'app'
$lnk.IconLocation     = "$icon,0"
$lnk.Description      = "Reconstruit l'app Pangya Closet depuis le viewer local et la lance"
$lnk.WindowStyle      = 7 # minimised: the console only matters when the build fails
$lnk.Save()
Write-Host "Raccourci : $path"
