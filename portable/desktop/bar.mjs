import { spawn } from "node:child_process";
import { once } from "node:events";
const gnome =
  process.platform === "linux" &&
  /gnome|unity/i.test(process.env.XDG_CURRENT_DESKTOP ?? "");
let watcher,
  restoreFailed = false;
export const bannerScript = `
import os, sys, time, select
from gi.repository import Gio
settings=Gio.Settings.new("org.gnome.desktop.notifications")
key="show-banners"
duration=int(sys.argv[1])
if duration not in (15,25,50) or not settings.is_writable(key) or not settings.get_boolean(key):
    sys.exit(1)
was_default=settings.get_user_value(key) is None
try:
    if not settings.set_boolean(key,False):
        sys.exit(1)
    Gio.Settings.sync()
    if settings.get_boolean(key):
        sys.exit(1)
    print("ready", flush=True)
    deadline=time.monotonic()+duration*60
    while time.monotonic()<deadline:
        ready=select.select([0],[],[],min(2,max(0,deadline-time.monotonic())))[0]
        if ready or os.getppid()==1:
            break
finally:
    if not settings.get_boolean(key):
        if was_default:
            settings.reset(key)
        else:
            settings.set_boolean(key,True)
        Gio.Settings.sync()
        if not settings.get_boolean(key):
            sys.exit(2)
`;
async function restoreBanners() {
  const running = watcher;
  if (!running) return;
  running.child.stdin.end();
  await running.finished;
  if (restoreFailed) throw Error("focus");
}
async function muteBanners(minutes, signal) {
  signal.throwIfAborted();
  const child = spawn(
    "/usr/bin/python3",
    ["-I", "-c", bannerScript, String(minutes)],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  child.stdin.on("error", () => {});
  const running = { child };
  watcher = running;
  running.finished = once(child, "close")
    .then(([code]) => {
      restoreFailed = code !== 0 && code !== 1;
    })
    .catch(() => {})
    .finally(() => {
      if (watcher === running) watcher = undefined;
    });
  try {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const output = await Promise.race([
      once(child.stdout, "data", { signal: timeout }),
      running.finished,
    ]);
    if (output?.[0]?.toString().trim() !== "ready") throw Error("focus");
    signal.throwIfAborted();
  } catch (e) {
    child.stdin.end();
    throw e;
  }
}
import { screen, Notification, globalShortcut, shell } from "electron";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { position, recallKeys } from "./bar";
let resumeShortcut = false;
export function resumeBar(win) {
  if (resumeShortcut && win && !win.isDestroyed()) {
    resumeShortcut = false;
    bind(win, key);
  }
}
let deadline = 0,
  timer,
  shortcut = false,
  key = "Space",
  path,
  writing = Promise.resolve();
const layouts = new Map();
const combo = (k) => "CommandOrControl+Shift+" + k;
function bind(win, k) {
  if (shortcut && k === key) return true;
  try {
    if (
      !globalShortcut.register(combo(k), () => {
        if (!win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
      })
    )
      return false;
    if (shortcut) globalShortcut.unregister(combo(key));
    key = k;
    shortcut = true;
    return true;
  } catch {
    return false;
  }
}
export function inFocus() {
  return deadline > Date.now();
}
export function resetBar() {
  watcher?.child.stdin.end();
  clearTimeout(timer);
  deadline = 0;
  if (shortcut) {
    resumeShortcut = true;
    globalShortcut.unregister(combo(key));
  }
  shortcut = false;
}
const layout = z.strictObject({
  display: z.number().int(),
  center: z.number().min(0).max(1),
  top: z.number().min(0).max(100000),
  edge: z.enum(["top", "bottom", "free"]).default("free"),
  width: z.union([z.literal(680), z.literal(820), z.literal(960)]).default(820),
});
const config = z.strictObject({
  layouts: z.array(layout).max(24),
  key: z.enum(recallKeys),
  enabled: z.boolean(),
});
const fallback = (display) => ({
  display,
  center: 0.5,
  top: 18,
  width: 820,
  edge: "top",
});
function save() {
  if (!path) return Promise.resolve();
  const destination = path,
    tmp = destination + randomUUID(),
    data = JSON.stringify({
      layouts: [...layouts.values()],
      key,
      enabled: shortcut,
    });
  const op = writing.then(async () => {
    try {
      await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
      await rename(tmp, destination);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  });
  writing = op.catch(() => {});
  return op;
}
function remember(row) {
  layouts.delete(row.display);
  layouts.set(row.display, row);
  if (layouts.size > 24) layouts.delete(layouts.keys().next().value);
}
function place(win, display, row, expanded) {
  const a = display.workArea,
    size = { width: expanded ? row.width : 242, height: expanded ? 720 : 70 };
  win.setBounds(
    position(
      a,
      size,
      row.center,
      row.edge === "bottom"
        ? a.height - size.height - 18
        : row.edge === "top"
          ? 18
          : row.top,
    ),
  );
}
const original = new WeakMap();
function restoreFrame(win) {
  const previous = original.get(win);
  if (!previous) return;
  const area = screen.getDisplayMatching(previous).workArea;
  win.setBounds(
    position(
      area,
      previous,
      (previous.x + previous.width / 2 - area.x) / area.width,
      previous.y - area.y,
    ),
  );
  original.delete(win);
}
function moveDock(win, direction) {
  restoreFrame(win);
  const b = win.getBounds(),
    a = screen.getDisplayMatching(b).workArea;
  const center =
    direction === "center"
      ? 0.5
      : direction === "left"
        ? (12 + b.width / 2) / a.width
        : direction === "right"
          ? 1 - (12 + b.width / 2) / a.width
          : (b.x + b.width / 2 - a.x) / a.width;
  const top =
    direction === "top"
      ? 12
      : direction === "bottom"
        ? a.height - b.height - 12
        : b.y - a.y;
  win.setBounds(position(a, b, center, top));
}
export function resizeBar(win, expanded) {
  if (original.has(win)) {
    if (expanded) {
      win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
      return;
    }
    restoreFrame(win);
  }
  const b = win.getBounds(),
    d = screen.getDisplayMatching(b),
    a = d.workArea,
    old = layouts.get(d.id);
  const row = {
    ...(old || fallback(d.id)),
    center: (b.x + b.width / 2 - a.x) / a.width,
  };
  if (!old || old.edge === "free") {
    row.edge = "free";
    row.top = b.y - a.y;
  }
  place(win, d, row, expanded);
}
export async function track(win, home) {
  path = join(home, "dock.json");
  try {
    const raw = JSON.parse(await readFile(path, "utf8")),
      parsed = config.safeParse(raw);
    if (parsed.success) {
      for (const row of parsed.data.layouts) remember(row);
      key = parsed.data.key;
      if (parsed.data.enabled) bind(win, key);
    } else remember(layout.parse(raw));
    const last = [...layouts.values()].at(-1),
      d = screen.getAllDisplays().find((d) => d.id === last?.display);
    if (d) place(win, d, last, win.getBounds().width > 242);
  } catch {}
  let delayed;
  win.on("move", () => {
    clearTimeout(delayed);
    delayed = setTimeout(() => {
      if (
        win.isDestroyed() ||
        !win.isVisible() ||
        original.has(win) ||
        win.isMinimized()
      )
        return;
      const b = win.getBounds(),
        d = screen.getDisplayMatching(b),
        a = d.workArea;
      const top = Math.max(0, b.y - a.y),
        bottom = a.height - b.height - top;
      const previous = layouts.get(d.id);
      const edge =
        a.height - b.height < 37
          ? (previous?.edge ?? "free")
          : Math.abs(bottom - 18) <= 2
            ? "bottom"
            : Math.abs(top - 18) <= 2
              ? "top"
              : "free";
      const row = layout.safeParse({
        display: d.id,
        width: previous?.width ?? 820,
        center: Math.max(0, Math.min(1, (b.x + b.width / 2 - a.x) / a.width)),
        top,
        edge,
      });
      if (row.success) {
        remember(row.data);
        void save().catch(() => {});
      }
    }, 450);
  });
  win.once("closed", () => clearTimeout(delayed));
}
export async function bar(req, { win, confirm, choose, signal, fail, native }) {
  if (req.action === "minimize") win.minimize();
  if (req.action === "maximize") {
    if (original.has(win)) restoreFrame(win);
    else {
      const b = win.getBounds();
      if (b.width <= 242) fail("invalid");
      win.setBounds(screen.getDisplayMatching(b).workArea);
      original.set(win, b);
    }
  }
  if (req.action === "move") moveDock(win, req.direction);
  if (req.action === "locate" || req.action === "layout") {
    original.delete(win);
    const display =
      req.display === undefined
        ? screen.getPrimaryDisplay()
        : screen.getAllDisplays().find((d) => d.id === req.display);
    if (!display) fail("screen");
    const row =
      req.action === "layout"
        ? { ...fallback(display.id), edge: req.edge, width: req.width }
        : (layouts.get(display.id) ?? fallback(display.id));
    place(win, display, row, win.getBounds().width > 242);
    remember(row);
    await save();
  }
  if (req.action === "shortcut") {
    if (!bind(win, req.key ?? key)) fail("shortcut");
    await save();
  }
  if (req.action === "disable") {
    resumeShortcut = false;
    if (shortcut) globalShortcut.unregister(combo(key));
    shortcut = false;
    await save();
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
    if (req.system && req.minutes) {
      if (!gnome) fail("invalid");
      await confirm(
        choose(
          "GNOME bildirimlerini geçici olarak gizle? Süre sonunda eski ayar geri yüklenir.",
          "Temporarily hide GNOME banners? The previous setting will be restored when focus ends.",
        ),
      );
      signal.throwIfAborted();
    }
    await restoreBanners();
    if (req.system && req.minutes) await muteBanners(req.minutes, signal);
    clearTimeout(timer);
    deadline = req.minutes ? Date.now() + 60000 * req.minutes : 0;
    if (deadline)
      timer = setTimeout(() => {
        deadline = 0;
        watcher?.child.stdin.end();
        if (!win.isDestroyed() && Notification.isSupported())
          new Notification({
            title: "Talon",
            body: choose("Odak süresi doldu.", "Focus time ended."),
          }).show();
      }, 60000 * req.minutes);
  }
  const row = layouts.get(screen.getDisplayMatching(win.getBounds()).id);
  return JSON.stringify({
    until: deadline,
    maximized: original.has(win),
    gnome,
    system: !!watcher,
    restoreFailed,
    shortcut,
    key,
    width: row?.width ?? 820,
    edge: row?.edge ?? "free",
  });
}
