"""Run only via dbus-run-session, with the compiled Linux binary in dist/native."""
import subprocess
import time
from gi.repository import Gio, GLib

service = "org.freedesktop.portal.Desktop"
path = "/org/freedesktop/portal/desktop"
session = path + "/session/test/one"
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
result = bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus",
                       "org.freedesktop.DBus", "RequestName",
                       GLib.Variant("(su)", (service, 4)), None, 0, 1000)
assert result.unpack() == (1,), "Test requires a private D-Bus."
events = []


def receive(conn, sender, obj, interface, name, args, call):
    events.append((name, args.unpack()))
    if name in ("CreateSession", "SelectDevices", "Start"):
        handle = path + "/request/test/" + name
        call.return_value(GLib.Variant("(o)", (handle,)))
        values = {}
        if name == "CreateSession":
            values["session_handle"] = GLib.Variant("s", session)
        if name == "Start":
            values["devices"] = GLib.Variant("u", grant)
        conn.emit_signal(sender, handle, "org.freedesktop.portal.Request",
                         "Response", GLib.Variant("(ua{sv})", (0, values)))
    else:
        call.return_value(None)


def register(obj, iface, methods):
    xml = '<node><interface name="org.freedesktop.portal.' + iface + '">'
    for method, params in methods.items():
        xml += '<method name="' + method + '">'
        for t in params.split():
            xml += '<arg type="' + t + '" direction="in"/>'
        if method in ("CreateSession", "SelectDevices", "Start"):
            xml += '<arg type="o" direction="out"/>'
        xml += "</method>"
    info = Gio.DBusNodeInfo.new_for_xml(xml + "</interface></node>")
    bus.register_object(obj, info.interfaces[0], receive)


register(path, "RemoteDesktop", {
    "CreateSession": "a{sv}", "SelectDevices": "o a{sv}", "Start": "o s a{sv}",
    "NotifyPointerButton": "o a{sv} i u", "NotifyKeyboardKeysym": "o a{sv} i u",
    "NotifyPointerAxisDiscrete": "o a{sv} u i"})
register(session, "Session", {"Close": ""})


def run(action, devices, command, expected):
    global grant
    grant = devices
    events.clear()
    child = subprocess.Popen(["dist/native/talon-action", action],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    child.stdin.write(command.encode("utf-8"))
    child.stdin.close()
    deadline = time.monotonic() + 4
    try:
        while child.poll() is None:
            assert time.monotonic() < deadline, events
            GLib.MainContext.default().iteration(False)
            time.sleep(0.001)
        assert (child.returncode == 0) == bool(expected), events
        assert events[-1][0] == "Close"
        assert events[1][1][1] == {"types": 1 if action == "type" else 2}
        assert [(name, args[2:]) for name, args in events if name.startswith("Notify")] == expected
    finally:
        child.kill()
        child.wait()


run("click", 0, "GO \n", [])
run("click", 2, "", [])
run("type", 2, "GO X\n", [])
run("click", 2, "GO \n", [("NotifyPointerButton", (272, i)) for i in [1, 0]])
run("up", 2, "GO \n", [("NotifyPointerAxisDiscrete", (0, -3))])
run("down", 2, "GO \n", [("NotifyPointerAxisDiscrete", (0, 3))])
run("type", 1, "GO İx\n", [("NotifyKeyboardKeysym", (cp, i))
                            for cp in [0x01000130, 120] for i in [1, 0]])
print("Wayland permission, handoff, click, scroll and Unicode input checks passed")
