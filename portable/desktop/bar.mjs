import { screen, Notification, globalShortcut, shell } from "electron";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { position } from "./bar";
const key = "CommandOrControl+Shift+Space";
let deadline = 0,
  timer,
  shortcut = false;
export function inFocus() {
  return deadline > Date.now();
}
export function resetBar() {
  clearTimeout(timer);
  deadline = 0;
  if (shortcut) globalShortcut.unregister(key);
  shortcut = false;
}
const layout = z.strictObject({
  display: z.number().int(),
  center: z.number().min(0).max(1),
  top: z.number().min(0).max(100000),
});
export async function track(win, home) {
  const path = join(home, "dock.json");
  try {
    const old = layout.parse(JSON.parse(await readFile(path, "utf8")));
    const display = screen.getAllDisplays().find((d) => d.id === old.display);
    if (display)
      win.setBounds(
        position(display.workArea, win.getBounds(), old.center, old.top),
      );
  } catch {}
  let save;
  win.on("move", () => {
    clearTimeout(save);
    save = setTimeout(async () => {
      if (win.isDestroyed() || !win.isVisible()) return;
      const bounds = win.getBounds(),
        display = screen.getDisplayMatching(bounds),
        area = display.workArea;
      const info = layout.safeParse({
        display: display.id,
        center: (bounds.x + bounds.width / 2 - area.x) / area.width,
        top: bounds.y - area.y,
      });
      if (!info.success) return;
      const tmp = path + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(info.data), {
          flag: "wx",
          mode: 0o600,
        });
        await rename(tmp, path);
      } catch {
        await rm(tmp, { force: true }).catch(() => {});
      }
    }, 450);
  });
  win.once("closed", () => clearTimeout(save));
}
export async function bar(req, { win, confirm, choose, signal, fail, native }) {
  if (req.action === "locate") {
    const display =
      req.display === undefined
        ? screen.getPrimaryDisplay()
        : screen.getAllDisplays().find((d) => d.id === req.display);
    if (!display) fail("screen");
    win.setBounds(position(display.workArea, win.getBounds(), 0.5, 18));
  }
  if (req.action === "shortcut" && !shortcut) {
    shortcut = globalShortcut.register(key, () => {
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
      }
    });
    if (!shortcut) fail("shortcut");
  }
  if (req.action === "disable" && shortcut) {
    globalShortcut.unregister(key);
    shortcut = false;
  }
  if (req.action === "settings") {
    await confirm(
      choose("Bildirim ayarlarını aç?", "Open notification settings?"),
    );
    signal.throwIfAborted();
    if (process.platform === "darwin")
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.Focus-Settings.extension",
      );
    else if (/kde/i.test(process.env.XDG_CURRENT_DESKTOP ?? ""))
      await native(
        "/usr/bin/systemsettings",
        ["kcm_notifications"],
        "",
        signal,
      );
    else
      await native(
        "/usr/bin/gnome-control-center",
        ["notifications"],
        "",
        signal,
      );
  }
  if (req.action === "focus") {
    clearTimeout(timer);
    deadline = req.minutes ? Date.now() + 60000 * req.minutes : 0;
    if (deadline)
      timer = setTimeout(() => {
        deadline = 0;
        if (!win.isDestroyed() && Notification.isSupported())
          new Notification({
            title: "Talon",
            body: choose("Odak süresi doldu.", "Focus time ended."),
          }).show();
      }, 60000 * req.minutes);
  }
  return JSON.stringify({ until: deadline, shortcut });
}
