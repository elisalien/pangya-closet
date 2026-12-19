# Create "Pangya Character Creator" shortcuts (Desktop and Start menu) with the app icon, plus a
# "Pangya Character Creator (Spout)" one in the Start menu. They open the viewer in its own window.
#
#   powershell -ExecutionPolicy Bypass -File tools\install_shortcut.ps1
#
# Run it again after moving the project folder. The icon is viewer\app.ico, the Pangya Reborn penguin
# (redraw it with tools\build_app_icon.py).

$root  = Split-Path -Parent $PSScriptRoot
$vbs   = Join-Path $root 'tools\launch_hidden.vbs'
$icon  = Join-Path $root 'viewer\app.ico'
$shell = New-Object -ComObject WScript.Shell

function New-AppShortcut([string]$path, [string]$arguments, [string]$description) {
    $lnk = $shell.CreateShortcut($path)
    $lnk.TargetPath       = "$env:WINDIR\System32\wscript.exe"
    $lnk.Arguments        = "`"$vbs`" $arguments".Trim()
    $lnk.WorkingDirectory = $root
    $lnk.IconLocation     = "$icon,0"
    $lnk.Description      = $description
    $lnk.Save()
    Write-Host "Raccourci : $path"
}

$desktop = [Environment]::GetFolderPath('Desktop')
$menu    = Join-Path ([Environment]::GetFolderPath('Programs')) 'Pangya Character Creator'
New-Item -ItemType Directory -Force $menu | Out-Null

New-AppShortcut (Join-Path $desktop 'Pangya Character Creator.lnk') '' 'Pangya Character Creator'
New-AppShortcut (Join-Path $menu 'Pangya Character Creator.lnk') '' 'Pangya Character Creator'
New-AppShortcut (Join-Path $menu 'Pangya Character Creator (Spout).lnk') '-Spout' 'Pangya Character Creator, sortie Spout'
