$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') {throw 'Invalid version'}
$name = "Talon-v$version-windows-x64.zip"
if (Test-Path -LiteralPath $name) {throw 'Archive already exists'}
$stage = Join-Path $env:RUNNER_TEMP ("talon-" + [Guid]::NewGuid())
$root = Join-Path $stage Talon
New-Item -ItemType Directory -Path "$root/editor","$root/licenses" | Out-Null
Copy-Item -LiteralPath src-tauri/target/release/talon.exe -Destination "$root/Talon.exe"
$engine = 'src-tauri/target/release/engine'
New-Item -ItemType Directory -Path "$root/engine" | Out-Null
foreach ($item in 'worker.cjs','download.cjs','bridge.cjs','node.exe','node_modules') {
  Copy-Item -LiteralPath "$engine/$item" -Destination "$root/engine" -Recurse
}
Copy-Item -LiteralPath extension -Destination "$root/extension" -Recurse
Copy-Item -LiteralPath editor/talon-editor.vsix -Destination "$root/editor"
Copy-Item -LiteralPath runtime/LICENSE-Whisper,runtime/LICENSE-whisper.cpp,assets/providers/LICENSE.txt,assets/providers/SOURCES.md -Destination "$root/licenses"
$node = node --version
if ($node -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') {throw 'Unexpected Node version'}
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$node/LICENSE" -OutFile "$root/licenses/node.txt" -MaximumRetryCount 3
foreach ($file in 'node.exe','worker.cjs','bridge.cjs','download.cjs','node_modules/playwright-core/package.json') {
  if (!(Test-Path -LiteralPath "$root/engine/$file" -PathType Leaf)) {throw "Missing $file"}
}
$unexpected = Get-ChildItem -LiteralPath $root -Recurse -File -Force | Where-Object { $_.Name -match '^(\.env|small\.bin)|\.(log|sqlite|db|pdb|key|pem|wav|bin)$' }
if ($unexpected) {throw 'Unexpected files in release'}
7z a -tzip -mx=5 $name $root
if ($LASTEXITCODE) {exit $LASTEXITCODE}
7z t $name
if ($LASTEXITCODE) {exit $LASTEXITCODE}
$hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $name" | Set-Content "$name.sha256" -Encoding ascii


foreach ($kind in 'voice','gpu') {
  $optional = Join-Path $stage $kind
  $label = if ($kind -eq 'voice') { 'cpu-base' } else { 'nvidia-turbo' }
  $archive = "Talon-v$version-windows-x64-whisper-$label.zip"
  if (Test-Path -LiteralPath $archive) {throw 'Archive already exists'}
  New-Item -ItemType Directory -Path "$optional/engine/$kind" | Out-Null
  $model = if ($kind -eq 'voice') { 'base.bin' } else { 'turbo.bin' }
  $executable = if ($kind -eq 'voice') { 'whisper-cli.exe' } else { 'listener.exe' }
  Copy-Item -LiteralPath "$engine/$kind/$model","$engine/$kind/$executable",runtime/LICENSE-Whisper,runtime/LICENSE-whisper.cpp -Destination "$optional/engine/$kind"
  Get-ChildItem -LiteralPath "$engine/$kind" -File -Filter '*.dll' | Copy-Item -Destination "$optional/engine/$kind"
  7z a -tzip -mx=3 $archive "$optional/engine"
  if ($LASTEXITCODE) {exit $LASTEXITCODE}
  7z t $archive
  if ($LASTEXITCODE) {exit $LASTEXITCODE}
  $sum = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
  "$sum  $archive" | Set-Content "$archive.sha256" -Encoding ascii
}
Copy-Item -LiteralPath "$engine/voice/base.bin" -Destination ggml-base.bin
if ((Get-FileHash ggml-base.bin).Hash -ne '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe') {throw 'Invalid model'}
