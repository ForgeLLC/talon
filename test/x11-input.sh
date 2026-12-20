#!/usr/bin/env bash
set -euo pipefail
# Exercise the same input commands used in action.mjs only in a disposable display.
[[ -n "${DISPLAY:-}" && -n "${XAUTHORITY:-}" ]]
[[ "$XAUTHORITY" == */xvfb-run.*/Xauthority ]]
export LC_ALL=C.UTF-8
events=$(mktemp)
openbox >/dev/null 2>&1 &
manager=$!
stdbuf -oL xev -name TalonInputTest -geometry 400x400+20+20 >"$events" &
probe=$!
trap 'kill "$probe" "$manager" 2>/dev/null || true; rm -f -- "$events"' EXIT
for i in {1..80}; do
  window=$(xdotool search --onlyvisible --name '^TalonInputTest$' | head -1 || true)
  if [[ -n "$window" ]] && xdotool windowactivate "$window" 2>/dev/null; then break; fi
  sleep .1
done
[[ -n "$window" ]]
xdotool mousemove --window "$window" 200 200
state() {
  xdotool getactivewindow
  xdotool getwindowfocus
  xdotool getmouselocation --shell
}
ready() { printf '%s' '{"action":"inputReady"}' | python3 -I portable/desktop/system.py; }
sleep .45
[[ "$(ready)" == ready ]]
xdotool keydown a
sleep .45
[[ "$(ready)" == busy ]]
xdotool keyup a
xdotool mousedown 1
sleep .45
[[ "$(ready)" == busy ]]
xdotool mouseup 1
sleep .45
[[ "$(ready)" == ready ]]
before=$(state)
[[ "$(xdotool getactivewindow)" == "$window" ]]
xdotool click 1
xdotool click 4
xdotool click 5
printf 'Talon' | xdotool type --delay 1 --file -
sleep .2
[[ "$before" == "$(state)" ]]
for button in 1 4 5; do grep -q "button $button," "$events"; done
for letter in T a l o n; do grep -q "keysym .* $letter)" "$events"; done
xdotool mousemove --window "$window" 220 200
[[ "$before" != "$(state)" ]]
echo 'X11 click, vertical scrolling, typing and pointer change passed'
