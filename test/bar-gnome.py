"""Exercise Gio using an isolated keyfile backend, never the desktop profile."""
import os
import pathlib
import subprocess
import sys
import tempfile

source = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
helper = source.split('export const bannerScript = `', 1)[1].split('`;', 1)[0]
with tempfile.TemporaryDirectory() as folder:
    env = dict(os.environ, XDG_CONFIG_HOME=folder, GSETTINGS_BACKEND="keyfile")

    def probe(command):
        script = ('from gi.repository import Gio; '
                  's=Gio.Settings.new("org.gnome.desktop.notifications"); '
                  'key="show-banners"; ' + command + '; Gio.Settings.sync()')
        return subprocess.check_output([sys.executable, "-I", "-c", script],
                                       env=env, text=True, timeout=6).strip()

    for initial in ("None", "true"):
        if initial == "true":
            probe("s.set_boolean(key,True)")
        with subprocess.Popen([sys.executable, "-I", "-c", helper, "15"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              env=env, text=True) as child:
            assert child.stdout.readline().strip() == "ready"
            assert probe("print(s.get_boolean(key))") == "False"
            child.stdin.close()
            assert child.wait(timeout=6) == 0
            assert probe("print(s.get_user_value(key))") == initial
    probe("s.set_boolean(key,False)")
    result = subprocess.run([sys.executable, "-I", "-c", helper, "15"],
                            stdin=subprocess.DEVNULL, env=env, timeout=6)
    assert result.returncode == 1
    assert probe("print(s.get_boolean(key))") == "False"
    print("Gio keyfile focus checks passed")
