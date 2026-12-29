# Builds ggml's CUDA backend with one CUDA toolkit and puts it into
# src-tauri\resources\bin as ggml-cuda<major>.dll, with the runtime it needs.
# build.ps1 calls it, in the environment of Visual Studio 2019.
#
# The llama.cpp worker loads one of these backends: see engine/cuda.rs. They
# are ggml's own CMake project and nothing else, configured like build.rs
# configures the rest of ggml.
param([Parameter(Mandatory)] [ValidateSet('11', '12', '13')] [string] $Major)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$cuda = (Get-Content (Join-Path $PSScriptRoot 'cuda.json') -Raw | ConvertFrom-Json).$Major
$toolkit = "C:\CUDA\jan-$Major"
$bin = Join-Path $root 'src-tauri\resources\bin'
$ggml = Join-Path $root 'src-tauri\plugins\tauri-plugin-llamacpp\vendor\llama.cpp\ggml'
# Short, because nvcc cannot open paths beyond 260 characters.
$build = "C:\CUDA\build-$Major"

function Invoke-Checked([string] $exe) {
  Write-Host "> $exe $args"
  & $exe @args
  if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}
function Find-Tool([string] $name) {
  # Some toolkits have their programs in bin, some in bin\x64.
  $file = Get-ChildItem "$toolkit\bin" -Recurse -Filter $name -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $file) { throw "$name was not found in $toolkit. Run scripts\windows\install-build-tools.ps1." }
  $file.FullName
}

$nvcc = Find-Tool 'nvcc.exe'
$env:CUDA_PATH = $toolkit
$env:CUDACXX = $nvcc
$env:PATH = "$toolkit\bin;$toolkit\bin\x64;$env:PATH"
$env:CC = 'cl'
$env:CXX = 'cl'

New-Item -ItemType Directory -Force "$build\project", $bin | Out-Null
# ggml refuses to be the top-level project without its tests.
Set-Content "$build\project\CMakeLists.txt" @'
cmake_minimum_required(VERSION 3.18)
project(jan_ggml_cuda C CXX ASM)
add_subdirectory(${JAN_GGML_SRC} ggml)
'@
Invoke-Checked cmake -G Ninja -S "$build\project" -B "$build\out" `
  "-DJAN_GGML_SRC=$($ggml -replace '\\', '/')" `
  "-DCMAKE_CUDA_COMPILER=$($nvcc -replace '\\', '/')" `
  "-DCUDAToolkit_ROOT=$($toolkit -replace '\\', '/')" `
  "-DCMAKE_CUDA_ARCHITECTURES=$($cuda.archs)" `
  -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DGGML_BACKEND_DL=ON `
  -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_CPU=OFF `
  -DGGML_CUDA=ON -DGGML_CUDA_GRAPHS=ON -DGGML_CUDA_NCCL=OFF
Invoke-Checked cmake --build "$build\out" --target ggml-cuda

$built = Get-ChildItem "$build\out" -Recurse -Filter 'ggml-cuda.dll' | Select-Object -First 1
if (-not $built) { throw 'The build left no ggml-cuda.dll' }
$module = Join-Path $bin "ggml-cuda$Major.dll"
Copy-Item $built.FullName $module -Force

# --- the machine code the cards need -------------------------------------------
$found = & (Find-Tool 'cuobjdump.exe') --list-elf $module | Out-String
foreach ($arch in $cuda.archs -split ';' | Where-Object { $_ -notlike '*-virtual' }) {
  $name = 'sm_' + ($arch -replace '-real$', '')
  if ($found -notmatch "$name\b") { throw "$module has no machine code for $name" }
}

# --- the runtime -------------------------------------------------------------------
# What a file imports, until everything is there. The rest is Windows, the VC++
# runtime of the installer, ggml itself, and the NVIDIA driver (nvcuda.dll).
$queue = [Collections.Generic.Queue[string]]::new()
$queue.Enqueue($module)
while ($queue.Count) {
  $imports = dumpbin /nologo /dependents $queue.Dequeue() | Select-String '^\s+(\S+\.dll)\s*$' |
    ForEach-Object { $_.Matches[0].Groups[1].Value }
  foreach ($name in $imports) {
    if ($name -in 'nvcuda.dll', 'ggml-base.dll' -or $name -match '^(api-ms-|vcruntime140|msvcp140)') { continue }
    if ((Test-Path "$bin\$name") -or (Test-Path "$env:SystemRoot\System32\$name")) { continue }
    Copy-Item (Find-Tool $name) $bin
    $queue.Enqueue("$bin\$name")
  }
}
Get-ChildItem $bin -Filter '*.dll' | ForEach-Object { '{0,8:N0} MB  {1}' -f ($_.Length / 1MB), $_.Name }
