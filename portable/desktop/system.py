"""Bounded X11 control with title, process, class and geometry revalidation."""
import json
import os
import subprocess
import sys
import signal
import time


def run(tool, *args):
    return subprocess.check_output(
        ["/usr/bin/" + tool, *args], timeout=3,
        stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        env={**os.environ, "LC_ALL": "C.UTF-8"},
    ).decode("utf8").strip()


def windows():
    rows = []
    for line in run("wmctrl", "-lpGx").splitlines():
        fields = line.split(None, 9)
        if len(fields) != 10:
            continue
        token, _, pid, x, y, w, h, app, _, title = fields
        if len(title) > 320 or not title or len(app) > 160:
            continue
        rows.append(dict(token=token, pid=int(pid), app=app, title=title,
                         x=int(x), y=int(y), width=int(w), height=int(h)))
    return rows[:100]


def main():
    req = json.loads(sys.stdin.buffer.read(8192))
    rows = windows()
    if req["action"] == "list":
        print(json.dumps(rows, ensure_ascii=False))
        return
    if req["action"] == "active":
        token = int(run("xdotool", "getactivewindow"))
        print(json.dumps(next(row for row in rows if int(row["token"], 16) == token), ensure_ascii=False))
        return
    target = req["target"]
    if target not in rows:
        raise RuntimeError("stale")
    token = target["token"]
    wid = str(int(token, 16))

    def verify(restoring=False):
        row = next((r for r in windows() if r["token"] == token), None)
        keys = ("app", "pid") if restoring and target["pid"] > 0 else ("title", "app", "pid")
        if row is None or any(row[k] != target[k] for k in keys):
            raise RuntimeError("changed")
        return row

    action = req["action"]
    if action == "focus":
        run("wmctrl", "-ia", token)
        time.sleep(0.18)
        verify()
        if run("xdotool", "getactivewindow") != wid:
            raise RuntimeError("focus")
    elif action == "minimize":
        run("xdotool", "windowminimize", wid)
        time.sleep(0.2)
        verify()
        if "_NET_WM_STATE_HIDDEN" not in run("xprop", "-id", token, "_NET_WM_STATE"):
            raise RuntimeError("minimize")
    elif action == "pin":
        above = "_NET_WM_STATE_ABOVE"

        def pinned():
            return above in run("xprop", "-id", token, "_NET_WM_STATE")

        def stop(*_):
            raise SystemExit(1)

        if not pinned():
            signal.signal(signal.SIGTERM, stop)
            try:
                run("wmctrl", "-ir", token, "-b", "add,above")
                time.sleep(0.2)
                if not pinned():
                    raise RuntimeError("pin")
                time.sleep(9.8)
            finally:
                signal.signal(signal.SIGTERM, signal.SIG_IGN)
                verify(restoring=True)
                run("wmctrl", "-ir", token, "-b", "remove,above")
                time.sleep(.2)
                if pinned():
                    raise RuntimeError("restore")
    elif action == "place":
        bounds = req["bounds"]
        run("wmctrl", "-ir", token, "-b", "remove,maximized_vert,maximized_horz")
        time.sleep(0.12)
        verify()
        run("wmctrl", "-ir", token, "-e", "0," + ",".join(
            str(int(bounds[k])) for k in ("x", "y", "width", "height")))
        time.sleep(0.25)
        current = verify()
        if any(abs(current[k] - bounds[k]) > 64 for k in bounds):
            raise RuntimeError("geometry")
    else:
        raise RuntimeError("action")
    print("ok")


if __name__ == "__main__":
    main()
