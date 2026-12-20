#!/usr/bin/env bash
set -euo pipefail
out="$(cat dist/package-path)"
version="$(node -p 'require("./package.json").version')"
arch="$(node -p 'process.arch')"
if [[ "$(uname)" == Darwin ]]; then
  file="Talon-v$version-macos-$arch.zip"
  "$out/Talon.app/Contents/MacOS/Talon" --talon-smoke
  ditto -c -k --keepParent "$out/Talon.app" "$file"
  unzip -tq "$file"
else
  file="Talon-v$version-linux-$arch.tar.gz"
  xvfb-run -a "$out/Talon" --talon-smoke
  tar -czf "$file" -C "$(dirname "$out")" "$(basename "$out")"
  tar -tzf "$file" >/dev/null
fi
shasum -a 256 "$file" > "$file.sha256"
