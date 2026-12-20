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
Copy-Item -LiteralPath src-tauri/target/release/engine -Destination "$root/engine" -Recurse
Copy-Item -LiteralPath extension -Destination "$root/extension" -Recurse
Copy-Item -LiteralPath editor/talon-editor.vsix -Destination "$root/editor"
Copy-Item -LiteralPath runtime/LICENSE-Whisper,runtime/LICENSE-whisper.cpp,assets/providers/LICENSE.txt,assets/providers/SOURCES.md -Destination "$root/licenses"
$node = node --version
if ($node -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') {throw 'Unexpected Node version'}
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$node/LICENSE" -OutFile "$root/licenses/node.txt" -MaximumRetryCount 3
foreach ($file in 'node.exe','worker.cjs','bridge.cjs','download.cjs','voice/base.bin','voice/whisper-cli.exe','gpu/turbo.bin','gpu/listener.exe','node_modules/playwright-core/package.json') {
  if (!(Test-Path -LiteralPath "$root/engine/$file" -PathType Leaf)) {throw "Missing $file"}
}
$unexpected = Get-ChildItem -LiteralPath $root -Recurse -File -Force | Where-Object { $_.Name -match '^(\.env|small\.bin)|\.(log|sqlite|db|pdb|key|pem|wav)$' }
if ($unexpected) {throw 'Unexpected files in release'}
7z a -tzip -mx=5 $name $root
if ($LASTEXITCODE) {exit $LASTEXITCODE}
7z t $name
if ($LASTEXITCODE) {exit $LASTEXITCODE}
$hash = (Get-FileHash -LiteralPath $name -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $name" | Set-Content "$name.sha256" -Encoding ascii

