# Start the Pangya Character Creator: local web server with Spout output (if not already running),
# then the viewer.
#
#   launch.ps1           opens the viewer in its own window (Chrome / Edge app window, app icon,
#                        no tabs or address bar)
#   launch.ps1 -Spout    same window, and starts the Spout output right away; the window keeps
#                        rendering when minimized or hidden behind other windows
#   launch.ps1 -Browser  opens the viewer in a tab of the default browser
#   -Perf quality|balanced|light   performance preset for this launch (else the one last chosen
#                        in Ambiance > Performances)
#
# The window uses its own browser profile (data\chrome-profile), so its saved looks are kept
# apart from your usual Chrome. Desktop and Start menu shortcuts: tools\install_shortcut.ps1.
param([switch]$Spout, [switch]$Browser, [ValidateSet('quality', 'balanced', 'light')][string]$Perf)

$root = $PSScriptRoot
$port = 8765
$url  = "http://localhost:$port/viewer/"
$query = @()
if ($Spout) { $query += 'spout=1' }
if ($Perf) { $query += "perf=$Perf" }
if ($query) { $url = "$url`?" + ($query -join '&') }

$running = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect('127.0.0.1', $port)
    $running = $client.Connected
    $client.Close()
} catch { }

if (-not $running) {
    $python = 'C:\Users\Ellie\AppData\Local\Programs\Python\Python310\python.exe'
    Start-Process -FilePath $python -WindowStyle Hidden -WorkingDirectory $root `
        -ArgumentList "`"$root\tools\serve.py`"", '--port', $port
    # wait for the server to answer (up to 5 s) so the window never opens on an error page
    for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $client = New-Object System.Net.Sockets.TcpClient
            $client.Connect('127.0.0.1', $port)
            $client.Close()
            break
        } catch { }
    }
}

$app = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($Browser -or -not $app) {
    if (-not $Browser) { Write-Warning 'Chrome / Edge introuvable : ouverture dans le navigateur par défaut.' }
    Start-Process $url
    exit
}

$switches = @(
    "--app=$url",
    "--user-data-dir=`"$root\data\chrome-profile`"",
    '--window-size=1600,950',
    '--no-first-run',
    '--no-default-browser-check'
)
# Chrome slows down and then stops a page whose window is minimized or covered. These switches
# turn that off, so the Spout output keeps its frame rate. They only take effect when this
# profile's browser is not already open.
if ($Spout) {
    $switches += @(
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling'
    )
}
Start-Process -FilePath $app -ArgumentList $switches
