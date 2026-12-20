import { globalShortcut, screen } from "electron";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
export async function perform(
  req,
  { signal, win, choose, fail, confirm, native },
) {
  const mac = process.platform === "darwin";
  if (
    !mac &&
    (!process.env.DISPLAY || process.env.XDG_SESSION_TYPE === "wayland")
  )
    fail("desktop");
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
      choose(
        "Hedef uygulamaya geç. İşaretçiyi konumlandır ve 20 saniye içinde Ctrl+Alt+Y ile bir kez uygula.",
        "Switch to the target app. Position the pointer and press Ctrl+Alt+Y within 20 seconds to apply once.",
      ),
  );
  signal.throwIfAborted();
  const xdo = (...args) =>
    native("/usr/bin/xdotool", args, Buffer.alloc(0), signal);
  const linuxState = async () =>
    await xdo(
      "getactivewindow",
      "getwindowfocus",
      "getmouselocation",
      "--shell",
    );
  let armed = false;
  try {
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
      armed = globalShortcut.register(shortcut, () => {
        stop();
        resolve(screen.getCursorScreenPoint());
      });
      if (!armed) {
        stop();
        reject(Error("desktop"));
      }
    });
    const state = mac ? "" : await linuxState();
    await delay(420, undefined, { signal });
    const current = screen.getCursorScreenPoint();
    if (win.isFocused() || current.x !== point.x || current.y !== point.y)
      fail("cancelled");
    if (mac)
      await native(
        join(process.resourcesPath, "talon-action"),
        [req.action],
        Buffer.from(req.text),
        signal,
      );
    else {
      if (state !== (await linuxState())) fail("cancelled");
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
    fail(e.message === "cancelled" ? "cancelled" : "desktop");
  } finally {
    if (armed) globalShortcut.unregister(shortcut);
  }
}
