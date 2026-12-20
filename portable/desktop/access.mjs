import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const item = z.strictObject({
  role: z.enum(["button", "tab", "group", "menu", "field", "check", "link"]),
  name: label,
  path: z.array(z.number().int().min(0).max(511)).max(16),
  enabled: z.boolean(),
});
const snapshot = z.strictObject({
  pid: z.number().int().positive(),
  app: label,
  title: label,
  items: z.array(item).max(100),
});
let layer;
const geometry = z.strictObject({
  x: z.number().min(-65536).max(65536),
  y: z.number().min(-65536).max(65536),
  width: z.number().positive().max(16384),
  height: z.number().positive().max(16384),
});
export function locate(view, req, first) {
  const current = snapshot.parse(view);
  if (
    first &&
    (first.pid !== current.pid ||
      first.app !== current.app ||
      first.title !== current.title)
  )
    throw Error("stale");
  const found = current.items.filter(
    (item) => item.name === req.name && item.role === req.role,
  );
  if (found.length > 1) throw Error("ambiguous");
  const control = found[0];
  if (!control || (req.action === "wait" && !control.enabled)) return null;
  return {
    pid: current.pid,
    title: current.title,
    app: current.app,
    control,
    operation: req.action,
  };
}
async function highlight(raw, signal) {
  const rect = geometry.parse(raw);
  if (process.env.XDG_SESSION_TYPE === "wayland") return false;
  const { BrowserWindow, screen } = await import("electron");
  signal.throwIfAborted();
  const bounds = {
    x: Math.floor(rect.x) - 3,
    y: Math.floor(rect.y) - 3,
    width: Math.ceil(rect.width) + 6,
    height: Math.ceil(rect.height) + 6,
  };
  const display = screen.getDisplayMatching(bounds);
  if (process.platform === "linux" && display.scaleFactor !== 1) return false;
  const d = display.bounds;
  if (
    bounds.x + bounds.width <= d.x ||
    bounds.y + bounds.height <= d.y ||
    bounds.x >= d.x + d.width ||
    bounds.y >= d.y + d.height
  )
    return false;
  const overlay = (layer = new BrowserWindow({
    ...bounds,
    alwaysOnTop: true,
    skipTaskbar: true,
    frame: false,
    transparent: true,
    focusable: false,
    show: false,
    resizable: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      javascript: false,
    },
  }));
  overlay.setIgnoreMouseEvents(true);
  const close = () => {
    if (!overlay.isDestroyed()) overlay.destroy();
    if (layer === overlay) layer = undefined;
  };
  try {
    await overlay.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<!doctype html><style>body{margin:0;height:100vh;box-sizing:border-box;border:3px solid #91c5ff;box-shadow:inset 0 0 0 1px #0c1017;border-radius:6px}</style>",
        ),
    );
    signal.throwIfAborted();
    overlay.showInactive();
    setTimeout(close, 2400);
    return true;
  } catch (e) {
    close();
    throw e;
  }
}
async function findControl(
  req,
  { signal, win, choose, confirm, native, fail },
) {
  await confirm(
    choose(
      req.action === "reveal"
        ? "Erişilebilir hedefe kaydır? Tıklama yapılmaz."
        : "Etiketi yerel olarak bul? Tıklama yapılmaz.",
      req.action === "reveal"
        ? "Scroll the accessible target into view without clicking?"
        : "Locate this label locally without clicking?",
    ) +
      "\n" +
      req.name +
      " · " +
      req.role +
      "\n" +
      choose(
        "3 saniye içinde pencereye geç.",
        "Switch to the window within 3 seconds.",
      ),
  );
  await delay(3000, undefined, { signal });
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  const mac = process.platform === "darwin";
  const read = async (payload) => {
    timeout.throwIfAborted();
    if (win.isFocused()) throw Error("focus");
    const result = await native(
      mac ? join(process.resourcesPath, "talon-access") : "/usr/bin/python3",
      mac ? [] : ["-I", join(process.resourcesPath, "access.py")],
      Buffer.from(JSON.stringify(payload)),
      timeout,
    );
    timeout.throwIfAborted();
    return JSON.parse(result);
  };
  let first;
  try {
    for (let i = 0; i < 12; i++) {
      const view = await read({ operation: req.action });
      const target = locate(view, req, first);
      first ??= view;
      if (target) {
        const rect = geometry.parse(await read(target));
        const shown = await highlight(rect, timeout);
        return (
          target.app +
          " · " +
          target.control.name +
          " · " +
          Math.round(rect.x) +
          ", " +
          Math.round(rect.y) +
          (shown
            ? ""
            : " · " +
              choose("İşaretleme kullanılamıyor.", "Highlight unavailable."))
        );
      }
      if (req.action !== "wait") break;
      await delay(500, undefined, { signal: timeout });
    }
  } catch (e) {
    return fail(e.message === "ambiguous" ? "ambiguous" : "stale");
  }
  return fail("stale");
}
let state;
export function clearAccess() {
  if (layer && !layer.isDestroyed()) layer.destroy();
  layer = undefined;
  state = undefined;
}
export function reviewAccess(value) {
  const view = snapshot.parse(value);
  const entries = new Map();
  const items = view.items.map((control) => {
    const id = randomUUID();
    const actionable =
      control.enabled &&
      control.role === "button" &&
      /^(?:zoom in|zoom out|show sidebar|hide sidebar|yakınlaştır|uzaklaştır|kenar çubuğunu göster|kenar çubuğunu gizle)$/u.test(
        control.name.toLocaleLowerCase("tr-TR").replace("zoom ın", "zoom in"),
      ) &&
      view.items.filter(
        (i) => i.name === control.name && i.role === control.role,
      ).length === 1;
    const writable =
      control.enabled &&
      control.role === "field" &&
      view.items.filter(
        (i) => i.role === control.role && i.name === control.name,
      ).length === 1;
    if (actionable || writable) entries.set(id, control);
    return { id, role: control.role, name: control.name, actionable, writable };
  });
  return {
    title: view.title,
    app: view.app,
    pid: view.pid,
    entries,
    items,
    expires: performance.now() + 60000,
  };
}

export async function accessTool(
  req,
  { signal, win, choose, fail, confirm, native },
) {
  const previous = state;
  clearAccess();
  if (["locate", "wait", "reveal"].includes(req.action))
    return findControl(req, { signal, win, choose, confirm, native, fail });
  let payload = {};
  const writing = req.action === "write",
    changing = writing || req.action === "press";
  if (changing) {
    const control = previous?.entries.get(req.id);
    if (
      !control ||
      (control.role === "field") !== writing ||
      performance.now() >= previous.expires
    )
      return fail("stale");
    payload = {
      ...(writing ? { text: req.text, operation: "write" } : {}),
      pid: previous.pid,
      app: previous.app,
      title: previous.title,
      control,
    };
    await confirm(
      (writing
        ? choose(
            "Alan boşsa bu metni yaz? Uygulama otomatik kaydedebilir.",
            "Write this text if empty? The app may autosave.",
          ) +
          "\n" +
          req.text
        : choose("Düğmeyi etkinleştir?", "Activate button?")) +
        "\n" +
        previous.app +
        " · " +
        previous.title +
        "\n" +
        control.name +
        "\n" +
        choose(
          "Onaydan sonra 3 saniye içinde aynı pencereye geç.",
          "Switch to the same window within 3 seconds of confirmation.",
        ),
    );
  } else if (req.action === "scan") {
    await confirm(
      choose(
        "Yerel erişilebilirlik etiketlerini oku? Onaydan sonra 3 saniye içinde hedef pencereye geç. Alan değerleri okunmaz.",
        "Read local accessibility labels? Switch to your target window within 3 seconds of confirmation. Field values are excluded.",
      ),
    );
  } else return fail("invalid");
  signal.throwIfAborted();
  await delay(3000, undefined, { signal });
  if (changing && performance.now() >= previous.expires) return fail("stale");
  if (win.isFocused()) return fail("focus");
  try {
    const mac = process.platform === "darwin";
    const result = await native(
      mac ? join(process.resourcesPath, "talon-access") : "/usr/bin/python3",
      mac ? [] : ["-I", join(process.resourcesPath, "access.py")],
      Buffer.from(JSON.stringify(payload)),
      AbortSignal.any([
        signal,
        AbortSignal.timeout(
          changing
            ? Math.max(
                1,
                Math.min(
                  9000,
                  Math.floor(previous.expires - performance.now()),
                ),
              )
            : 9000,
        ),
      ]),
    );
    signal.throwIfAborted();
    if (changing) {
      if (result !== "ok") throw Error();
      if (writing) return choose("Metin doğrulandı.", "Text verified.");
      return choose(
        "İstek iletildi. Sonucu kontrol et.",
        "Activation sent. Check the result.",
      );
    }
    state = reviewAccess(JSON.parse(result));
    return JSON.stringify({
      app: state.app,
      title: state.title,
      items: state.items,
    });
  } catch {
    if (writing && !signal.aborted)
      return choose(
        "Yazma doğrulanamadı. Tekrarlamadan önce alanı kontrol et.",
        "Could not verify the write. Check the field before retrying.",
      );
    return fail(changing ? "stale" : "access");
  }
}
