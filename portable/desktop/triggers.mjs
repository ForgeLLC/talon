import { randomUUID } from "node:crypto";
import { join, isAbsolute, parse } from "node:path";
import {
  readFile,
  writeFile,
  rename,
  rm,
  opendir,
  lstat,
  realpath,
} from "node:fs/promises";
import { routines } from "./flow";
import { triggerRequest, reminders } from "./triggers.ts";
export function nextLocal(at, now) {
  const [hour, minute] = at.split(":").map(Number);
  const date = new Date(now);
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= now) date.setDate(date.getDate() + 1);
  return date.getTime();
}
export function due(item, now) {
  if (item.next > now) return false;
  const missed = now - item.next >= 60000;
  item.next = nextLocal(item.at, now);
  if (missed && item.missed === "skip") return false;
  item.pending = true;
  return true;
}
export function newStable(previous, current) {
  if (!previous)
    return {
      seen: new Set(current.keys()),
      pending: new Map(),
      changed: false,
    };
  const pending = new Map(),
    seen = new Set();
  let changed = false;
  for (const [name, stamp] of current) {
    if (previous.seen.has(name)) seen.add(name);
    else if (previous.pending.get(name) === stamp) {
      changed = true;
      seen.add(name);
    } else pending.set(name, stamp);
  }
  return { seen, pending, changed };
}
async function identity(folder) {
  if (
    !isAbsolute(folder) ||
    parse(folder).root === folder ||
    (await realpath(folder)) !== folder
  )
    throw Error("folder");
  const info = await lstat(folder, { bigint: true });
  if (!info.isDirectory()) throw Error("folder");
  return info.dev + "." + info.ino;
}
async function snapshot(item, signal) {
  if ((await identity(item.folder)) !== item.identity) throw Error("folder");
  const files = new Map();
  let count = 0;
  for await (const entry of await opendir(item.folder)) {
    signal.throwIfAborted();
    if (++count > 250) throw Error("full");
    if (
      !entry.isFile() ||
      entry.name.startsWith(".") ||
      /\.(part|crdownload|download|partial|tmp)$/i.test(entry.name)
    )
      continue;
    const info = await lstat(join(item.folder, entry.name), { bigint: true });
    if (info.isFile()) files.set(entry.name, info.size + "." + info.mtimeNs);
  }
  return files;
}
let monitor;
let serial = Promise.resolve();
function exclusive(fn) {
  const task = serial.then(fn);
  serial = task.catch(() => {});
  return task;
}
async function load(path, schema) {
  try {
    return schema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
async function refresh(home, signal, change) {
  const file = join(home, "triggers.json");
  signal.throwIfAborted();
  const flows = await load(join(home, "flows.json"), routines);
  const data = await load(file, reminders);
  const usable = flows.filter(
    (f) => f.index < f.definition.steps.length && !f.pending,
  );
  const items = data.filter((t) => usable.some((f) => f.id === t.id));
  const before = JSON.stringify(data);
  await change(items, usable);
  signal.throwIfAborted();
  if (JSON.stringify(items) !== before) {
    const tmp = file + "." + randomUUID();
    try {
      await writeFile(tmp, JSON.stringify(reminders.parse(items)), {
        flag: "wx",
        mode: 0o600,
      });
      signal.throwIfAborted();
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  }
  return JSON.stringify(items);
}
export function stopTriggers() {
  monitor?.controller.abort();
  clearTimeout(monitor?.timer);
  monitor = undefined;
}
export function startTriggers({ home, win, choose, inFocus = () => false }) {
  stopTriggers();
  const active = (monitor = {
    controller: new AbortController(),
    folders: new Map(),
  });
  const signal = active.controller.signal;
  let initial = true;
  async function poll() {
    if (signal.aborted || win.isDestroyed()) return;
    const dueIds = [];
    try {
      await exclusive(() =>
        refresh(home, signal, async (items) => {
          for (const item of items) {
            signal.throwIfAborted();
            if (item.kind === "time") {
              const missed = item.next <= Date.now() - 60000;
              if (due(item, Date.now()) || (initial && item.pending))
                dueIds.push({
                  id: item.id,
                  ask: missed && item.missed === "ask",
                });
            } else {
              try {
                const observed = newStable(
                  active.folders.get(item.id),
                  await snapshot(item, signal),
                );
                active.folders.set(item.id, observed);
                if (
                  (observed.changed && !item.pending) ||
                  (initial && item.pending)
                ) {
                  item.pending = true;
                  dueIds.push({ id: item.id });
                }
              } catch {
                items.splice(items.indexOf(item), 1);
                active.folders.delete(item.id);
                dueIds.push({ error: true });
                break;
              }
            }
          }
        }),
      );
      initial = false;
      if (!signal.aborted && dueIds.length && !inFocus()) {
        const { Notification, dialog } = await import("electron");
        if (signal.aborted || win.isDestroyed()) return;
        const note = dueIds.some((e) => e.error)
          ? choose(
              "Klasör izleme durdu. İş akışlarında klasörü yeniden seç.",
              "Folder monitoring stopped. Select the folder again in Workflows.",
            )
          : choose(
              "İş akışlarında bekleyen bir öneri var. Otomatik işlem yapılmadı.",
              "A workflow suggestion is waiting. Nothing ran automatically.",
            );
        if (dueIds.some((e) => e.ask)) {
          const { response } = await dialog.showMessageBox(win, {
            message: choose(
              "Kaçırılan zamanlamayı iş akışlarında incelemek ister misin?",
              "Review the missed reminder in Workflows?",
            ),
            buttons: [
              choose("Sonra", "Later"),
              choose("Talon’u göster", "Show Talon"),
            ],
            defaultId: 0,
            cancelId: 0,
          });
          if (response === 1 && !signal.aborted && !win.isDestroyed())
            win.show();
        } else if (Notification.isSupported())
          new Notification({ title: "Talon", body: note }).show();
      }
    } finally {
      if (!signal.aborted)
        active.timer = setTimeout(() => void poll().catch(() => {}), 12000);
    }
  }
  void poll().catch(() => {});
}
export async function triggerTool(raw, { home, win, signal, choose, confirm }) {
  const req = triggerRequest.parse(raw);
  let folder, stamp, files;
  if (req.action === "folder") {
    const { dialog } = await import("electron");
    const pick = await dialog.showOpenDialog(win, {
      properties: ["openDirectory"],
    });
    if (pick.canceled) throw Error("cancelled");
    folder = await realpath(pick.filePaths[0]);
    await confirm(
      choose(
        "Yeni dosyalarda yalnızca öneri göster? Klasör yolu cihazda saklanır.",
        "Suggest only when a new file arrives? The folder path stays on this device.",
      ) +
        "\n" +
        folder,
    );
    signal.throwIfAborted();
    stamp = await identity(folder);
    files = await snapshot({ folder, identity: stamp }, signal);
  }
  return exclusive(() =>
    refresh(home, signal, async (items, flows) => {
      if (req.action === "list") return;
      if (!flows.some((f) => f.id === req.id)) throw Error("stale");
      const index = items.findIndex((t) => t.id === req.id);
      if (req.action === "ack") {
        if (index >= 0) items[index].pending = false;
        return;
      }
      if (index >= 0) items.splice(index, 1);
      monitor?.folders.delete(req.id);
      if (req.action === "remove") return;
      if (items.length >= 8) throw Error("full");
      if (req.action === "time")
        items.push({
          id: req.id,
          kind: "time",
          pending: false,
          at: req.at,
          next: nextLocal(req.at, Date.now()),
          missed: req.missed,
        });
      if (req.action === "folder") {
        items.push({
          id: req.id,
          kind: "folder",
          pending: false,
          folder,
          identity: stamp,
        });
        monitor?.folders.set(req.id, newStable(undefined, files));
      }
    }),
  );
}
