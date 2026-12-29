# Checks an installer the way its user meets it: on a machine without a WebView2
# or VC++ runtime and without a network. Made for a throwaway CI machine -- it
# removes the installed runtimes and blocks outgoing traffic of the programs it
# starts.
param(
  [Parameter(Mandatory)] [string] $Installer,
  [string] $Output = 'report'
)
if (-not $env:CI) { throw 'This script removes system components. It only runs on CI.' }

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
New-Item -ItemType Directory -Force $Output | Out-Null
$failures = @()
function Check([string] $what, [bool] $ok) {
  Write-Host ("{0}  {1}" -f $(if ($ok) { 'ok  ' } else { 'FAIL' }), $what)
  if (-not $ok) { $script:failures += $what }
}

function Save-Desktop([string] $file) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $screen = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = New-Object Drawing.Bitmap $screen.Width, $screen.Height
  [Drawing.Graphics]::FromImage($image).CopyFromScreen($screen.Location, [Drawing.Point]::Empty, $screen.Size)
  $image.Save($file)
}

$webviewClient = 'EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
function Get-WebView2Version {
  foreach ($key in "HKLM:\SOFTWARE\WOW6432Node\Microsoft\$webviewClient", "HKCU:\SOFTWARE\Microsoft\$webviewClient") {
    $pv = (Get-ItemProperty $key -ErrorAction SilentlyContinue).pv
    if ($pv) { return $pv }
  }
}

# --- a machine without the runtimes -----------------------------------------
Write-Host "WebView2 on the image: $(Get-WebView2Version)"
Get-Process msedge, msedgewebview2, MicrosoftEdgeUpdate -ErrorAction SilentlyContinue | Stop-Process -Force
Get-ChildItem "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\Installer\setup.exe" -ErrorAction SilentlyContinue |
  ForEach-Object {
    Start-Process $_.FullName -Wait -ArgumentList '--uninstall', '--msedgewebview', '--system-level', '--verbose-logging', '--force-uninstall'
  }
Remove-Item "HKLM:\SOFTWARE\WOW6432Node\Microsoft\$webviewClient" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView" -Recurse -Force -ErrorAction SilentlyContinue
Check 'WebView2 is gone before the installation' (-not (Get-WebView2Version))

# --- without a network -------------------------------------------------------
# Everything but this machine itself is unreachable, except for the runner's own
# agent, which has to report back.
$agents = Get-Process | Where-Object { $_.Path -and $_.ProcessName -match '^(Runner\.|hosted-compute|provisioner|WaAppAgent|WindowsAzure)' } |
  Select-Object -ExpandProperty Path -Unique
foreach ($agent in $agents) {
  New-NetFirewallRule -DisplayName "agent $agent" -Direction Outbound -Action Allow -Program $agent | Out-Null
}
New-NetFirewallRule -DisplayName 'loopback' -Direction Outbound -Action Allow -RemoteAddress 127.0.0.1 | Out-Null
Set-NetFirewallProfile -Profile Domain, Public, Private -Enabled True -DefaultOutboundAction Block

try {
  $online = try { (Invoke-WebRequest 'https://www.microsoft.com' -TimeoutSec 10 -UseBasicParsing).StatusCode } catch { $null }
  Check 'the network is blocked' (-not $online)

  # --- installation ----------------------------------------------------------
  Write-Host ('The installer has {0:N0} bytes' -f (Get-Item $Installer).Length)
  $process = Start-Process $Installer -ArgumentList '/S' -Wait -PassThru
  Check "the installer exits with 0 (got $($process.ExitCode))" ($process.ExitCode -eq 0)

  $version = Get-WebView2Version
  Check "WebView2 96 is installed (got '$version')" ($version -eq '96.0.1054.62')

  $dir = Join-Path $env:LOCALAPPDATA 'Programs\Jan'
  Get-ChildItem $dir -Recurse -File -ErrorAction SilentlyContinue |
    ForEach-Object { '{0,12:N0}  {1}' -f $_.Length, $_.FullName.Substring($dir.Length + 1) } |
    Tee-Object (Join-Path $Output 'installed-files.txt')
  foreach ($file in @(
      'Jan-Desktop.exe', 'bun.exe', 'uv.exe', 'resources\bin\node.exe',
      'resources\mcp\search-mcp-server.cjs', 'resources\mcp\server-filesystem.cjs',
      'resources\mcp\server-sequential-thinking.cjs', 'resources\mcp\serper-search-scrape-mcp-server.cjs',
      'resources\browser-extension\jan-browser-mcp-0.14.4.crx', 'resources\browser-extension\unpacked\mcp-bridge.js',
      'resources\bin\jan-llama-worker.exe', 'resources\bin\ggml.dll', 'resources\bin\ggml-base.dll',
      'resources\bin\ggml-vulkan.dll', 'resources\bin\sqlite-vec.dll',
      'resources\bin\ggml-cuda12.dll', 'resources\bin\cudart64_12.dll', 'resources\bin\cublas64_12.dll', 'resources\bin\cublasLt64_12.dll',
      'resources\models\all-MiniLM-L6-v2-ggml-model-f16.gguf', 'resources\help\Jan.chm')) {
    $item = Get-Item (Join-Path $dir $file) -ErrorAction SilentlyContinue
    Check "installed: $file" ($item -and $item.Length -gt 10000)
  }

  # --- the engine starts -----------------------------------------------------
  $global:LASTEXITCODE = 1
  $worker = try { & "$dir\resources\bin\jan-llama-worker.exe" --version 2>&1 | Out-String } catch { "$_" }
  Check "the engine starts: $($worker.Trim())" ($LASTEXITCODE -eq 0)

  # --- nothing is missing ----------------------------------------------------
  # Every library a program or another library imports is beside it or part of
  # Windows, except for those of a graphics driver, which this machine lacks. That
  # is also why the CUDA backend cannot simply be loaded here.
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  $dumpbin = & $vswhere -latest -products * -find 'VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe' | Select-Object -First 1
  Check "dumpbin is on the image: $dumpbin" ([bool]$dumpbin)
  foreach ($file in Get-ChildItem $dir, "$dir\resources\bin" -File | Where-Object Extension -in '.exe', '.dll') {
    $missing = & $dumpbin /nologo /dependents $file.FullName | Select-String '^\s+(\S+\.dll)\s*$' |
      ForEach-Object { $_.Matches[0].Groups[1].Value } |
      Where-Object {
        $_ -notmatch '^(api-ms-|ext-ms-)' -and $_ -notin 'nvcuda.dll', 'vulkan-1.dll' -and
        -not (Test-Path (Join-Path $file.DirectoryName $_)) -and -not (Test-Path "$env:SystemRoot\System32\$_")
      }
    Check "$($file.Name) has all it needs $(if ($missing) { "(missing: $missing)" })" (-not $missing)
  }

  # --- the app starts, in WebView2 96 ----------------------------------------
  # The installer starts the app itself; a second one would only hand over to it.
  Get-Process Jan-Desktop, msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
  Start-Process "$dir\Jan-Desktop.exe"
  $page = $null
  foreach ($i in 1..60) {
    Start-Sleep 1
    $pages = try { Invoke-RestMethod 'http://127.0.0.1:9333/json' -TimeoutSec 3 } catch { @() }
    $page = $pages | Where-Object { $_.type -eq 'page' -and $_.url -match 'tauri\.localhost' } | Select-Object -First 1
    if ($page) { break }
  }
  Check 'the app opens its window' ([bool]$page)
  $browser = try { (Invoke-RestMethod 'http://127.0.0.1:9333/json/version').Browser } catch { '' }
  Check "it runs in WebView2 96 (got '$browser')" ($browser -match '/96\.')

  if ($page) {
    Start-Sleep 15
    node (Join-Path $PSScriptRoot 'test-app.mjs') $page.webSocketDebuggerUrl $Output
    Check 'the app works (test-app.mjs)' ($LASTEXITCODE -eq 0)

    $help = Get-Process hh -ErrorAction SilentlyContinue | Select-Object -First 1
    Check "the help opens (window '$($help.MainWindowTitle)')" ($help -and $help.MainWindowTitle)
    Save-Desktop (Join-Path $Output 'desktop.png')
  }
} finally {
  Get-ChildItem "$env:APPDATA\Jan" -Recurse -Filter '*.log' -ErrorAction SilentlyContinue |
    ForEach-Object { Copy-Item $_.FullName (Join-Path $Output "log-$($_.Name)") -ErrorAction SilentlyContinue }
  Get-Process Jan-Desktop, jan-llama-worker, msedgewebview2, hh -ErrorAction SilentlyContinue | Stop-Process -Force
  Set-NetFirewallProfile -Profile Domain, Public, Private -DefaultOutboundAction Allow
}

if ($failures) { throw "$($failures.Count) check(s) failed: $($failures -join '; ')" }
