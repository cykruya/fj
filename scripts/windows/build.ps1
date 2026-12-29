# Builds the complete offline installer with Visual Studio 2019:
#
#   powershell -ExecutionPolicy Bypass -File scripts\windows\build.ps1
#
# The result is src-tauri\target\release\bundle\nsis\Jan_<version>_x64-setup.exe.
# install-build-tools.ps1 installs the compilers. This build downloads its
# dependencies; the installer it produces downloads nothing.
#
#   -Step engine   only the llama.cpp worker for CPUs and Vulkan (src-tauri\resources\bin)
#   -Step cuda11   only its CUDA 11 backend; also cuda12 and cuda13
#   -Step app      only the app and the installer, around an engine already built
param([ValidateSet('all', 'engine', 'cuda11', 'cuda12', 'cuda13', 'app')] [string] $Step = 'all')

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

function Invoke-Checked([string] $exe) {
  Write-Host "> $exe $args"
  & $exe @args
  if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}

# The environment of VS 2019's "x64 Native Tools Command Prompt". cl, link and
# rustc all follow these variables, so nothing picks up a newer Visual Studio
# that happens to be installed as well.
function Enter-VisualStudio2019 {
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  $path = if (Test-Path $vswhere) {
    & $vswhere -version '[16.0,17.0)' -products * -latest `
      -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  }
  if (-not $path) {
    throw 'Visual Studio 2019 with the C++ tools (v142) was not found. Run scripts\windows\install-build-tools.ps1 as administrator.'
  }
  cmd /c "`"$path\VC\Auxiliary\Build\vcvars64.bat`" >nul 2>&1 && set" | ForEach-Object {
    $name, $value = $_ -split '=', 2
    if ($name -and $null -ne $value) { Set-Item -LiteralPath "Env:$name" -Value $value }
  }
  if ($env:VCToolsVersion -notlike '14.2*') {
    throw "Expected toolset v142 (14.2x), got '$env:VCToolsVersion'."
  }
  Write-Host "Visual Studio 2019, toolset $env:VCToolsVersion, Windows SDK $env:WindowsSDKVersion"
}

# Which linker wrote a binary is in its header.
function Assert-BuiltWithVS2019([string] $file) {
  $version = (dumpbin /headers $file | Select-String '([\d.]+) linker version').Matches[0].Groups[1].Value
  if ($version -notlike '14.2*') { throw "$file was linked by $version, not Visual Studio 2019" }
  Write-Host "$file`: linker $version"
}

Enter-VisualStudio2019

if (-not $env:VULKAN_SDK -and (Test-Path 'C:\VulkanSDK\jan')) { $env:VULKAN_SDK = 'C:\VulkanSDK\jan' }
if ($env:VULKAN_SDK) { $env:PATH = "$env:VULKAN_SDK\Bin;$env:PATH" }

$tools = 'git', 'node', 'cargo', 'cl'
if ($Step -ne 'app') { $tools += 'cmake', 'ninja' }
foreach ($tool in $tools) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not on PATH" }
}

# Git's own bash: a bare `bash` can be WSL's.
$bash = Join-Path (Split-Path (Split-Path (Get-Command git).Source)) 'bin\bash.exe'
if (-not (Test-Path $bash)) { throw "Git Bash was not found at $bash" }

if ($Step -ne 'app') { Invoke-Checked $bash 'src-tauri/build-utils/fetch-engine-source.sh' }

# First, because staging the engine clears what an earlier build left.
if ($Step -in 'all', 'engine') {
  $features = 'engine-vulkan'
  Invoke-Checked $bash 'src-tauri/build-utils/check-engine-toolchain.sh' 'vulkan' $features
  Push-Location 'src-tauri\plugins\tauri-plugin-llamacpp'
  try {
    Invoke-Checked cargo build --locked --release --features $features --bin jan-llama-worker
  } finally {
    Pop-Location
  }
  Invoke-Checked $bash 'src-tauri/build-utils/stage-engine.sh' 'release'
}

foreach ($major in '11', '12', '13') {
  if ($Step -in 'all', "cuda$major") { & "$PSScriptRoot\build-cuda.ps1" -Major $major }
}

if ($Step -ne 'app') {
  Get-ChildItem 'src-tauri\resources\bin' -Include 'jan-llama-worker.exe', 'ggml*.dll' -Recurse |
    ForEach-Object { Assert-BuiltWithVS2019 $_.FullName }
}

if ($Step -in 'all', 'app') {
  Invoke-Checked corepack enable
  $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
  Invoke-Checked corepack yarn install --immutable
  Invoke-Checked corepack yarn build:tauri:plugin:api
  Invoke-Checked corepack yarn build:core
  Invoke-Checked corepack yarn build:extensions
  Invoke-Checked corepack yarn build:help
  Invoke-Checked corepack yarn build:mcp
  Invoke-Checked corepack yarn build:tauri
  Assert-BuiltWithVS2019 'src-tauri\target\release\Jan-Desktop.exe'
  Get-ChildItem 'src-tauri\target\release\bundle\nsis\*.exe' |
    ForEach-Object { Write-Host "$($_.FullName) ($([math]::Round($_.Length / 1MB)) MB)" }
}
