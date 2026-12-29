# Installs what scripts/windows/build.ps1 needs and a stock Windows does not
# have: Visual Studio 2019 Build Tools (toolset v142 and a Windows 10 SDK), the
# Vulkan SDK and three CUDA compilers. Run it once, as administrator.
#
# Git, Node.js 20, Rust (rustup), CMake and Ninja are ordinary installs and are
# only checked for, by build.ps1.
#
#   -For <step>   only what `build.ps1 -Step <step>` needs
param([ValidateSet('all', 'engine', 'cuda11', 'cuda12', 'cuda13', 'app')] [string] $For = 'all')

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

if ($For -notin 'all', 'engine') {
  Write-Host 'The Vulkan SDK is not needed.'
} elseif (Test-Path "$vulkanRoot\Bin\glslc.exe") {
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

$releases = Get-Content (Join-Path $PSScriptRoot 'cuda.json') -Raw | ConvertFrom-Json
foreach ($major in '11', '12', '13') {
  if ($For -notin 'all', "cuda$major") { continue }
  $cudaRoot = "C:\CUDA\jan-$major"
  $release = $releases.$major.release
  if (Test-Path "$cudaRoot\$release") {
    Write-Host "CUDA $release`: $cudaRoot"
    continue
  }
  Write-Host "Installing the CUDA $release compiler and cuBLAS..."
  $base = 'https://developer.download.nvidia.com/compute/cuda/redist'
  $manifest = Invoke-RestMethod "$base/redistrib_$release.json"
  New-Item -ItemType Directory -Force $cudaRoot | Out-Null
  # What compiling ggml-cuda takes. The full toolkit installer would also replace
  # the graphics driver.
  foreach ($name in 'cuda_nvcc', 'cuda_crt', 'libnvvm', 'libnvptxcompiler', 'libnvjitlink',
    'libnvfatbin', 'cuda_cuobjdump', 'cuda_nvdisasm', 'cuda_nvprune', 'cuda_cuxxfilt', 'cuda_nvrtc',
    'cuda_cudart', 'libcublas', 'cuda_cccl', 'cuda_nvtx', 'cuda_profiler_api') {
    $package = $manifest.$name.'windows-x86_64'
    # Older releases have some of these inside cuda_nvcc, or not at all.
    if (-not $package) { continue }
    $archive = Join-Path $temp "$name.zip"
    Invoke-WebRequest "$base/$($package.relative_path)" -OutFile $archive
    if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $package.sha256) {
      throw "$name does not match the hash in NVIDIA's manifest"
    }
    # Every archive is <name>-archive\{bin,lib,include}; together they make one toolkit.
    & "$env:SystemRoot\System32\tar.exe" -xf $archive -C $cudaRoot --strip-components 1
    if ($LASTEXITCODE -ne 0) { throw "Could not unpack $name" }
    Remove-Item $archive
  }
  # Marks a complete toolkit.
  New-Item -ItemType File "$cudaRoot\$release" | Out-Null
}
