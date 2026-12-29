# Installs what scripts/windows/build.ps1 needs and a stock Windows does not
# have: Visual Studio 2019 Build Tools (toolset v142 and a Windows 10 SDK) and
# the Vulkan SDK. Run it once, as administrator.
#
# Git, Node.js 20, Rust (rustup), CMake and Ninja are ordinary installs and are
# only checked for, by build.ps1.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$vulkanVersion = '1.4.363.0'
$vulkanRoot = 'C:\VulkanSDK\jan'
$temp = New-Item -ItemType Directory -Force (Join-Path $env:TEMP 'jan-build-tools')

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs2019 = if (Test-Path $vswhere) {
  & $vswhere -version '[16.0,17.0)' -products * -latest `
    -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
}
if ($vs2019) {
  Write-Host "Visual Studio 2019: $vs2019"
} else {
  Write-Host 'Installing Visual Studio 2019 Build Tools...'
  $setup = Join-Path $temp 'vs_buildtools.exe'
  Invoke-WebRequest 'https://aka.ms/vs/16/release/vs_buildtools.exe' -OutFile $setup
  $process = Start-Process $setup -Wait -PassThru -ArgumentList @(
    '--quiet', '--wait', '--norestart', '--nocache',
    '--add', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '--add', 'Microsoft.VisualStudio.Component.Windows10SDK.19041'
  )
  # 3010: installed, restart pending.
  if ($process.ExitCode -notin 0, 3010) {
    throw "The Visual Studio 2019 Build Tools installer failed with $($process.ExitCode)"
  }
}

if (Test-Path "$vulkanRoot\Bin\glslc.exe") {
  Write-Host "Vulkan SDK: $vulkanRoot"
} else {
  Write-Host 'Installing the Vulkan SDK...'
  $setup = Join-Path $temp 'vulkan-sdk.exe'
  Invoke-WebRequest "https://sdk.lunarg.com/sdk/download/$vulkanVersion/windows/vulkansdk-windows-X64-$vulkanVersion.exe" -OutFile $setup
  $process = Start-Process $setup -Wait -PassThru -ArgumentList @(
    '--root', $vulkanRoot, '--accept-licenses', '--default-answer',
    '--confirm-command', 'install', 'copy_only=1'
  )
  if ($process.ExitCode -ne 0) {
    throw "The Vulkan SDK installer failed with $($process.ExitCode)"
  }
}
