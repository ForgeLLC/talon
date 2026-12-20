param([switch]$Gpu)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$voice = Join-Path $root 'src-tauri/engine/voice'
$cache = Join-Path $root 'src-tauri/target/voice-build'
New-Item -ItemType Directory -Path $voice,$cache -Force | Out-Null
function Get-TalonDependency([string]$Url,[string]$Target,[string]$Digest) {
    if ((Test-Path -LiteralPath $Target) -and (Get-FileHash -LiteralPath $Target).Hash -eq $Digest) {return}
    $download = "$Target.download"
    curl.exe -fsSL --retry 2 --max-time 360 --proto '=https' --proto-redir '=https' $Url -o $download
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $download).Hash -ne $Digest) {throw 'Dosya doğrulanamadı.'}
    Move-Item -LiteralPath $download -Destination $Target -Force
}
$zip = Join-Path $cache 'whisper.zip'
Get-TalonDependency 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip' $zip 'b1514ebc099765e39fa37eb780b92a140a94c86bb0b3b3d98226b38825979732'
Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $cache 'files') -Force
$bin = Get-ChildItem (Join-Path $cache 'files') -Recurse -File -Filter whisper-cli.exe | Select-Object -First 1
if (!$bin) {throw 'Ses motoru bulunamadı.'}
foreach($name in 'whisper-cli.exe','ggml-base.dll','ggml-cpu.dll','ggml.dll','whisper.dll'){
    Copy-Item -LiteralPath (Join-Path $bin.DirectoryName $name) -Destination $voice -Force
}
Get-TalonDependency 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin' (Join-Path $voice 'base.bin') '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSE-Whisper'),(Join-Path $PSScriptRoot 'LICENSE-whisper.cpp') -Destination $voice -Force
if ($Gpu) {
  $target = Join-Path $root 'src-tauri/target'
  $gpuDir = Join-Path $root 'src-tauri/engine/gpu'
  New-Item -Type Directory -Force $gpuDir | Out-Null
  $gpuArchive = Join-Path $target 'cuda.zip'
  Get-TalonDependency 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-cublas-12.4.0-bin-x64.zip' $gpuArchive '54a3c012e6c567e2e8bed874cdf49c55f018ec8d90bb5d5271568aa573291b2d'
  $headers = Join-Path $target 'whisper-src.tar.gz'
  Get-TalonDependency 'https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.8.2' $headers 'BCEE25589BB8052D9E155369F6759A05729A2022D2A8085C1AA4345108523077'
  tar.exe -xf $headers -C $target whisper.cpp-1.8.2/include whisper.cpp-1.8.2/ggml/include
  if($LASTEXITCODE){throw 'Başlıklar yüklenemedi.'}
  tar.exe -xf $gpuArchive -C $cache
  if($LASTEXITCODE){throw 'CUDA arşivi açılamadı.'}
  Get-ChildItem (Join-Path $cache 'Release') -File -Filter *.dll | Where-Object Name -notmatch 'SDL|nvblas' | Copy-Item -Destination $gpuDir -Force
  Get-TalonDependency 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin' (Join-Path $gpuDir 'turbo.bin') '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
  & (Join-Path $PSScriptRoot 'build-listener.cmd')
  if($LASTEXITCODE){throw 'Ses çalışanı derlenemedi.'}
}
