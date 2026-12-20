#!/usr/bin/env bash
set -euo pipefail
out="$(cat dist/package-path)"
version="$(node -p 'require("./package.json").version')"
arch="$(node -p 'process.arch')"
if [[ "$(uname)" == Darwin ]]; then
  file="Talon-v$version-macos-$arch.zip"
  resources="$out/Talon.app/Contents/Resources"
  test -x "$resources/talon-access"
  test -x "$resources/talon-system"
  "$out/Talon.app/Contents/MacOS/Talon" --talon-smoke
  ditto -c -k --keepParent "$out/Talon.app" "$file"
  unzip -tq "$file"
else
  file="Talon-v$version-linux-$arch.tar.gz"
  resources="$out/resources"
  test -s "$resources/access.py"
  test -s "$resources/system.py"
  xvfb-run -a "$out/Talon" --talon-smoke
  tar -czf "$file" -C "$(dirname "$out")" "$(basename "$out")"
  tar -tzf "$file" >/dev/null
fi
test -s "$resources/extension/manifest.json"
test -x "$resources/talon-action"
test -x "$resources/whisper-cli"
test -x "$resources/talon-voice"
test -s "$resources/office.py"
test -s "$resources/organize.py"
test -s "$resources/office_cli.py"
test -s "$resources/requirements.txt"
resources="$(cd "$resources" && pwd -P)"
if [[ -n "${RUNNER_TEMP:-}" && -x "$RUNNER_TEMP/office/bin/python" ]]; then
  python="$RUNNER_TEMP/office/bin/python"
  work="$(mktemp -d)"
  (
    cd "$work"
    printf 'City,Amount\nAnkara,5\n' > fixture.csv
    mkdir TalonOffice
    cd TalonOffice
    "$python" -I -c 'import json,os; print(json.dumps(dict(op=82,arg="B",path=os.path.realpath("../fixture.csv"))))' | "$python" -I -X utf8 "$resources/office_cli.py" | "$python" -I -c 'import sys,json; result=json.load(sys.stdin); assert result.get("folder") and not result.get("error"),result'
  )
fi
shasum -a 256 "$file" > "$file.sha256"
