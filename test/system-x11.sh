#!/usr/bin/env bash
set -euo pipefail
[[ "${XAUTHORITY:-}" == */xvfb-run.*/Xauthority ]]
openbox >/dev/null 2>&1 &
manager=$!
stdbuf -oL xev -name TalonSystemTest -geometry 400x400+20+20 >/dev/null &
probe=$!
trap 'kill "$probe" "$manager" 2>/dev/null || true' EXIT
python3 -I - <<'PY'
import json, subprocess, time
def call(action,ok=True,**options):
    result=subprocess.run(["/usr/bin/python3","-I","portable/desktop/system.py"],input=json.dumps(dict(action=action,**options)),capture_output=True,text=True,timeout=20)
    assert (result.returncode==0)==ok, (action,result.stderr)
    return json.loads(result.stdout) if action in ("list","active") else result.stdout.strip()
def lookup():
    for _ in range(30):
        matches=[row for row in call("list") if row["title"]=="TalonSystemTest"]
        if len(matches)==1:return matches[0]
        time.sleep(.1)
    raise RuntimeError()
first=lookup()
assert call("focus",target=first)=="ok"
assert call("place",target=lookup(),bounds=dict(x=80,y=80,width=600,height=450))=="ok"
call("minimize",ok=False,target=first)
assert call("minimize",target=lookup())=="ok"
assert call("focus",target=lookup())=="ok"
assert call("active")["title"]=="TalonSystemTest"
assert call("pin",target=lookup())=="ok"
print("X11 pin and restore, focus, geometry, stale target, minimize and restore passed")
PY
