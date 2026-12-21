@echo off
rem Rebuild the desktop app from the local viewer and start it (the same as "npm start" in app\):
rem tools\build_app.py copies viewer\ into app\web\viewer\, then Electron opens the app.
rem The "Pangya Closet (rebuild)" desktop shortcut runs this file (tools\install_rebuild_shortcut.ps1).
rem Installs the Node packages first if app\node_modules is missing.
cd /d "%~dp0..\app"
if not exist node_modules (
  echo Installation des paquets Node...
  call npm install || goto :fail
)
call npm start || goto :fail
exit /b 0

:fail
echo.
echo La reconstruction de l'app a echoue (voir ci-dessus).
pause
exit /b 1
