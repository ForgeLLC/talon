import { spawn } from "node:child_process";
import { globalShortcut, screen } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
async function preparePortal(action, signal) {
  const child = spawn(join(process.resourcesPath, "talon-action"), [action], {
    signal,
    timeout: 90000,
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
  });
  let closed = false;
  let wake;
  const ready = new Promise((resolve) => {
    wake = resolve;
  });
  const done = new Promise((resolve) => {
    child.on("error", () => {
      closed = true;
      wake(false);
      resolve(false);
    });
    child.on("close", (code) => {
      closed = true;
      wake(false);
      resolve(code === 0);
    });
    child.stdin.on("error", () => {
      closed = true;
      wake(false);
      resolve(false);
    });
  });
  child.stdout.setEncoding("utf8");
  let line = "";
  child.stdout.on("data", (data) => {
    line += data;
    if (line.includes("\n")) wake(line === "READY\n");
  });
  const abort = () => {
    if (!closed) child.kill();
  };
  if (!(await ready)) {
    abort();
    throw Error("desktop");
  }
  return {
    abort,
    async apply(text) {
      signal.throwIfAborted();
      if (closed) throw Error("desktop");
      child.stdin.end("GO " + text + "\n");
      if (!(await done)) throw Error("desktop");
    },
  };
}
export async function perform(
  req,
  { signal, win, choose, fail, confirm, native },
) {
  const mac = process.platform === "darwin";
  const wayland =
    !mac &&
    Boolean(
      process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === "wayland",
    );
  if (!mac && !wayland && !process.env.DISPLAY) fail("desktop");
  const shortcut = "Control+Alt+Y";
  const label = {
    type: choose("Yaz", "Type") + " · " + req.text,
    click: choose("Tıkla", "Click"),
    up: choose("Yukarı kaydır", "Scroll up"),
    down: choose("Aşağı kaydır", "Scroll down"),
  }[req.action];
  if (req.action === "type" && !req.text.trim()) fail("invalid");
  await confirm(
    label +
      "\n" +
      (wayland
        ? choose(
            "Önce sistemde giriş iznini onayla. Portal farklı bir kısayol atarsa onu kullan. ",
            "Approve input access first. Use the shortcut assigned by the portal if different. ",
          )
        : "") +
      choose(
        "Hedef uygulamaya geç. İşaretçiyi konumlandır ve 20 saniye içinde Ctrl+Alt+Y ile bir kez uygula.",
        "Switch to the target app. Position the pointer and press Ctrl+Alt+Y within 20 seconds to apply once.",
      ),
  );
  signal.throwIfAborted();
  const xdo = (...args) =>
    native("/usr/bin/xdotool", args, Buffer.alloc(0), signal);
  const linuxState = async () => {
    const state = await Promise.all([
      xdo("getactivewindow"),
      xdo("getwindowfocus"),
      xdo("getmouselocation", "--shell"),
    ]);
    if (!state.every(Boolean)) fail("desktop");
    return state.join("\n");
  };
  let armed = false,
    portal;
  try {
    if (wayland) portal = await preparePortal(req.action, signal);
    signal.throwIfAborted();
    const point = await new Promise((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
      };
      const cancel = () => {
        stop();
        reject(Error("cancelled"));
      };
      const timer = setTimeout(cancel, 20000);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        armed = globalShortcut.register(shortcut, () => {
          stop();
          resolve(wayland ? null : screen.getCursorScreenPoint());
        });
      } catch {
        armed = false;
      }
      if (!armed) {
        stop();
        reject(Error("desktop"));
      }
    });
    const state = mac || wayland ? "" : await linuxState();
    await delay(mac || wayland ? 420 : 650, undefined, { signal });
    const current = wayland ? null : screen.getCursorScreenPoint();
    if (
      win.isFocused() ||
      (!wayland && (current.x !== point.x || current.y !== point.y))
    )
      fail("cancelled");
    if (portal) await portal.apply(req.text);
    else if (mac)
      await native(
        join(process.resourcesPath, "talon-action"),
        [req.action],
        Buffer.from(req.text),
        signal,
      );
    else {
      if (state !== (await linuxState())) fail("cancelled");
      const ready = await native(
        "/usr/bin/python3",
        ["-I", join(process.resourcesPath, "system.py")],
        Buffer.from(JSON.stringify({ action: "inputReady" })),
        signal,
      );
      if (ready !== "ready") fail("cancelled");
      if (req.action === "type")
        await native(
          "/usr/bin/xdotool",
          ["type", "--delay", "1", "--file", "-"],
          Buffer.from(req.text),
          signal,
        );
      else await xdo("click", { click: "1", up: "4", down: "5" }[req.action]);
    }
    return choose(
      "Giriş iletildi. Sonucu kontrol et.",
      "Input sent. Check the result.",
    );
  } catch (e) {
    fail(signal.aborted || e.message === "cancelled" ? "cancelled" : "desktop");
  } finally {
    portal?.abort();
    if (armed) globalShortcut.unregister(shortcut);
  }
}
