import { randomUUID, createHash } from "node:crypto";
import { join, basename, extname } from "node:path";
import {
  readFile,
  writeFile,
  rename,
  readdir,
  lstat,
  statfs,
} from "node:fs/promises";
import { homedir, totalmem, freemem, cpus } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { dialog, shell } from "electron";
import { z } from "zod";
import { systemView, aliasName } from "./system";
const mac = process.platform === "darwin";
const roots = mac
  ? ["/Applications", "/System/Applications", "/System/Applications/Utilities"]
  : ["/usr/share/applications", "/usr/local/share/applications"];
const fold = (name) =>
  name.normalize().trim().toLowerCase().replaceAll("i̇", "i");
const validAlias = aliasName.refine(
  (name) =>
    !/(^| )(open|aç|açma|sonra|then|önce|first|stop|dur|cancel|iptal|sil|delete|gönder|send|sistem|system|belge|document|editor|calculator|bekle|wait)( |$)/u.test(
      fold(name),
    ) &&
    ![
      "metin editörü",
      "hesap makinesi",
      "show system info",
      "sistem bilgilerini göster",
    ].includes(fold(name)),
);
const records = z
  .array(
    z.strictObject({
      name: validAlias,
      path: z.string().max(900),
      stamp: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  .max(48);
async function aliases(home) {
  const path = join(home, "app-aliases.json");
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > 128000) throw Error("invalid");
    return records.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
async function saveAliases(home, rows) {
  const path = join(home, "app-aliases.json"),
    tmp = path + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(records.parse(rows)), {
    flag: "wx",
    mode: 0o600,
  });
  await rename(tmp, path);
}
async function stamp(path) {
  const name = basename(path);
  if (
    !valid(name) ||
    name.startsWith(".") ||
    !name.endsWith(mac ? ".app" : ".desktop") ||
    !roots.some((root) => join(root, name) === path)
  )
    throw Error("stale");
  const meta = await lstat(path, { bigint: true });
  if (mac ? !meta.isDirectory() : !meta.isFile()) throw Error("stale");
  const check = mac ? join(path, "Contents", "Info.plist") : path;
  if (mac && !(await lstat(join(path, "Contents"))).isDirectory())
    throw Error("stale");
  const info = await lstat(check);
  if (!info.isFile() || info.size > 2097152) throw Error("stale");
  return createHash("sha256")
    .update([meta.dev, meta.ino, meta.mtimeNs].join(":"))
    .update(await readFile(check))
    .digest("hex");
}
export async function launchAlias(
  req,
  { home, signal, choose, fail, confirm, native },
) {
  const command = fold(req.text).replace(/[.!?]+$/u, "");
  const name = command.startsWith("open ")
    ? command.slice(5)
    : command.endsWith(" aç")
      ? command.slice(0, -3)
      : command;
  if (!validAlias.safeParse(name).success) fail("commands");
  const matches = (await aliases(home)).filter((r) => fold(r.name) === name);
  if (matches.length !== 1) fail("commands");
  const item = matches[0];
  const verify = async () => {
    if ((await stamp(item.path).catch(() => null)) !== item.stamp)
      fail("stale");
    signal.throwIfAborted();
  };
  await verify();
  const detail = item.name + " → " + item.path;
  if (req.preview) return choose("Önizleme · ", "Preview · ") + detail;
  await confirm(
    choose("Kayıtlı uygulamayı aç?", "Open saved application?") + "\n" + detail,
  );
  const latest = (await aliases(home)).filter((r) => fold(r.name) === name);
  if (
    latest.length !== 1 ||
    latest[0].path !== item.path ||
    latest[0].stamp !== item.stamp
  )
    fail("stale");
  await verify();
  await native(
    mac ? "/usr/bin/open" : "/usr/bin/gio",
    mac ? [item.path] : ["launch", item.path],
    Buffer.alloc(0),
    signal,
  );
  return choose("Açma isteği iletildi.", "Launch requested.");
}
let bookmark;
import { usbList, eject } from "./system-usb.mjs";
const entries = new Map();
export function clearSystem() {
  bookmark = undefined;
  entries.clear();
}
const valid = (value) =>
  typeof value === "string" &&
  value.length <= 600 &&
  !/[\p{Cc}\p{Cf}]/u.test(value);
const target = z.strictObject({
  token: z.string().max(30),
  pid: z.number().int(),
  app: z.string().max(160),
  title: z.string().max(320),
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
});
export function grid(area, count, scale) {
  if (
    !Number.isInteger(count) ||
    count < 2 ||
    count > 6 ||
    !Number.isFinite(scale) ||
    scale <= 0
  )
    throw Error("invalid");
  const rows = count === 2 ? 1 : 2,
    first = Math.ceil(count / rows);
  return Array.from({ length: count }, (_, i) => {
    const row = i < first ? 0 : 1,
      cols = row === 0 ? first : count - first,
      col = i % first;
    const x = (k) => Math.round(scale * (area.x + (area.width * k) / cols)),
      y = (k) => Math.round(scale * (area.y + (area.height * k) / rows));
    return {
      x: x(col),
      y: y(row),
      width: x(col + 1) - x(col),
      height: y(row + 1) - y(row),
    };
  });
}
export function placement(area, action, scale) {
  const half = Math.floor(area.width / 2);
  const rect = { ...area };
  if (action === "left" || action === "right") {
    rect.width = half;
    if (action === "right") rect.x += area.width - half;
  } else if (action === "center") {
    rect.x += Math.round(area.width * 0.1);
    rect.y += Math.round(area.height * 0.1);
    rect.width = Math.round(area.width * 0.8);
    rect.height = Math.round(area.height * 0.8);
  }
  return Object.fromEntries(
    Object.entries(rect).map(([key, value]) => [
      key,
      Math.round(value * scale),
    ]),
  );
}
export function devices(raw, kind) {
  return JSON.parse(raw)
    .slice(0, 60)
    .flatMap((s) => {
      const label =
        kind === "sink"
          ? s.description || s.name
          : s.properties?.["application.name"];
      if (!valid(label) || !Number.isSafeInteger(s.index) || s.index < 0)
        return [];
      const values = Object.values(s.volume || {}).map((v) => v.value);
      if (!values.length || !values.every(Number.isFinite)) return [];
      return [
        {
          key: JSON.stringify([
            s.index,
            s.name,
            label,
            s.properties?.["application.process.id"],
            s.properties?.["object.serial"],
          ]),
          name: label,
          index: s.index,
          kind,
          level: Math.round((Math.max(...values) * 100) / 65536),
          sink: s.sink,
        },
      ];
    });
}
export async function systemTool(
  req,
  { win, signal, choose, fail, confirm, native, screen, home },
) {
  const run = (command, ...args) =>
    native(
      mac && command === "ps"
        ? "/bin/ps"
        : mac && command === "diskutil"
          ? "/usr/sbin/diskutil"
          : "/usr/bin/" + command,
      args,
      Buffer.alloc(0),
      signal,
    );
  const { action } = req;
  const list = [],
    info = (name) => add("info", name);
  function add(kind, name, data) {
    if (!valid(name) || list.length >= 150) return;
    const id = randomUUID();
    if (data) entries.set(id, { kind, name, data, until: Date.now() + 60000 });
    list.push({ kind, name, id, level: data?.level });
  }
  const view = (message = "") =>
    JSON.stringify(systemView.parse({ message, items: list }));
  const done = () => view(choose("İşlem doğrulandı.", "Action verified."));
  const accepted = () =>
    view(
      choose(
        "İstek iletildi. Sonucu kontrol et.",
        "Request submitted. Check the result.",
      ),
    );
  const find = (id, kind) => {
    const item = entries.get(id);
    if (!item || item.until < Date.now() || (kind && item.kind !== kind))
      fail("stale");
    return item;
  };
  const ask = async (message) => {
    await confirm(message);
    signal.throwIfAborted();
  };
  const windowCall = (params) =>
    native(
      mac ? join(process.resourcesPath, "talon-system") : "/usr/bin/python3",
      mac ? [] : ["-I", join(process.resourcesPath, "system.py")],
      Buffer.from(JSON.stringify(params)),
      signal,
    );

  const packages = async () => {
    if (mac) fail("invalid");
    const results = [];
    const fp = await run(
      "flatpak",
      "list",
      "--app",
      "--columns=application",
    ).catch(() => "");
    for (const app of fp.split("\n"))
      if (/^[a-zA-Z][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9_-]+){2,}$/u.test(app))
        results.push({ tool: "flatpak", app });
    const snap = await run("snap", "list").catch(() => "");
    for (const line of snap.split("\n").slice(1)) {
      const app = line.split(/\s+/)[0];
      if (
        /^[a-z][a-z0-9-]*$/u.test(app) &&
        (await lstat("/snap/bin/" + app).catch(() => null))
      )
        results.push({ tool: "snap", app });
    }
    return results;
  };
  if (action === "packages") {
    await ask(
      choose(
        "Flatpak ve Snap uygulamalarını listele?",
        "List Flatpak and Snap apps?",
      ),
    );
    entries.clear();
    for (const r of await packages()) add("package", r.tool + " · " + r.app, r);
    return view(
      list.length ? String(list.length) : choose("Kayıt yok.", "No entries."),
    );
  }
  if (action === "packageOpen") {
    const item = find(req.id, "package");
    await ask(
      choose("Uygulamayı aç?", "Launch application?") + "\n" + item.name,
    );
    if (
      !(await packages()).some(
        (p) => p.tool === item.data.tool && p.app === item.data.app,
      )
    )
      fail("stale");
    find(req.id, "package");
    entries.clear();
    const { spawn } = await import("node:child_process");
    await new Promise((resolve, reject) => {
      const proc = spawn("/usr/bin/" + item.data.tool, ["run", item.data.app], {
        stdio: "ignore",
        detached: true,
      });
      proc.once("spawn", () => {
        proc.unref();
        resolve();
      });
      proc.once("error", reject);
    });
    return accepted();
  }
  if (action === "bookmark") {
    await ask(
      choose(
        "Üç saniye içinde anımsanacak pencereye geç.",
        "Switch to the window to remember within three seconds.",
      ),
    );
    await delay(3000, undefined, { signal });
    const row = target.parse(
      JSON.parse(await windowCall({ action: "active" })),
    );
    if (win.isFocused() || row.pid === process.pid || row.app === "Talon")
      fail("stale");
    bookmark = { row, until: Date.now() + 600000 };
    entries.clear();
    return view(
      choose("Pencere anımsandı · ", "Window remembered · ") + row.title,
    );
  }
  if (action === "returnWindow") {
    const saved = bookmark;
    if (!saved || Date.now() > saved.until) fail("stale");
    await ask(
      choose("Bu pencereye dön?", "Return to window?") + "\n" + saved.row.title,
    );
    if (saved !== bookmark || Date.now() > saved.until) fail("stale");
    bookmark = undefined;
    entries.clear();
    const current = target
      .array()
      .parse(JSON.parse(await windowCall({ action: "list" })))
      .filter((w) =>
        ["pid", "token", "app", "title"].every((k) => w[k] === saved.row[k]),
      );
    if (
      current.length !== 1 ||
      (await windowCall({ action: "focus", target: current[0] })) !== "ok"
    )
      fail("stale");
    return done();
  }
  if (action === "pin") {
    if (mac) fail("invalid");
    const item = find(req.id, "window");
    await ask(
      choose("10 saniye üstte tut?", "Keep above for ten seconds?") +
        "\n" +
        item.name,
    );
    find(req.id, "window");
    entries.clear();
    if ((await windowCall({ action: "pin", target: item.data })) !== "ok")
      fail("verify");
    return done();
  }
  if (action === "eject") {
    const item = find(req.id, "usb");
    await ask(
      choose(
        "USB diski güvenle çıkar? Kaydetmeyi ve aktarımları önce bitir.",
        "Eject USB drive? Finish saving and transferring files first.",
      ) +
        "\n" +
        item.name,
    );
    find(req.id, "usb");
    entries.clear();
    await eject(mac, item.data, run, signal);
    return done();
  }
  if (action === "capability") {
    const item = find(req.id, "app");
    await ask(
      choose(
        "Desteklenen dosya türlerini oku?",
        "Read declared file associations?",
      ) +
        "\n" +
        item.name,
    );
    const path = item.data.path;
    await stamp(path);
    if (mac) {
      const data = JSON.parse(
        await run(
          "plutil",
          "-convert",
          "json",
          "-o",
          "-",
          join(path, "Contents", "Info.plist"),
        ),
      );
      info(item.name + " · " + String(data.CFBundleShortVersionString || ""));
      for (const r of (data.CFBundleDocumentTypes || []).slice(0, 70))
        info(
          [
            r.CFBundleTypeRole,
            r.CFBundleTypeName,
            ...(r.CFBundleTypeExtensions || r.LSItemContentTypes || []),
          ]
            .filter(Boolean)
            .join(" · ")
            .slice(0, 500),
        );
    } else {
      const content = await readFile(path, "utf8");
      for (const line of content.split(/\r?\n/)) {
        if (line.startsWith("MimeType="))
          for (const type of line.slice(9).split(";").filter(Boolean))
            info(type);
        if (line.startsWith("Actions=")) info(line.slice(8));
      }
    }
    entries.clear();
    return view(
      choose(
        "Uygulama bildirimi · Düzenleme, kaydetme ve dışa aktarma sınanmadı.",
        "Declared associations · Editing, saving and exporting untested.",
      ),
    );
  }
  const outputs = async () =>
    z
      .array(
        z.strictObject({
          name: z.string().max(200),
          id: z.string().max(512),
          selected: z.boolean(),
        }),
      )
      .max(100)
      .parse(JSON.parse(await windowCall({ action: "outputs" })));
  if (action === "selectOutput") {
    const item = find(req.id, "device");
    await ask(
      choose(
        "Sistem ses çıkışını değiştir?",
        "Change default system audio output?",
      ) +
        "\n" +
        item.name,
    );
    const now = await outputs();
    if (!now.some((d) => d.id === item.data.id && d.name === item.data.name))
      fail("stale");
    find(req.id, "device");
    entries.clear();
    await windowCall({ action: "selectOutput", device: item.data.id });
    await delay(300, undefined, { signal });
    if (!(await outputs()).some((d) => d.id === item.data.id && d.selected))
      fail("verify");
    return done();
  }
  const getAudio = async () => {
    if (mac) {
      const opts = await outputs();
      const level = Number(
        await run(
          "osascript",
          "-e",
          "output volume of (get volume settings)",
        ).catch(() => "NaN"),
      );
      return opts.map((s) => ({
        kind: s.selected && Number.isFinite(level) ? "sink" : "device",
        id: s.id,
        key: s.id,
        name: s.name,
        level: s.selected && Number.isFinite(level) ? level : undefined,
      }));
    }
    return [
      ...devices(await run("pactl", "-f", "json", "list", "sinks"), "sink"),
      ...devices(
        await run("pactl", "-f", "json", "list", "sink-inputs"),
        "stream",
      ),
    ];
  };
  if (action === "tile") {
    const ids = req.ids;
    if (
      !ids ||
      ids.length < 2 ||
      ids.length > 6 ||
      new Set(ids).size !== ids.length
    )
      fail("invalid");
    const selected = ids.map((id) => find(id, "window"));
    const display = () =>
      req.display === undefined
        ? screen.getDisplayMatching(win.getBounds())
        : screen.getAllDisplays().find((d) => d.id === req.display);
    const d = display();
    if (!d) fail("screen");
    const cells = grid(d.workArea, ids.length, mac ? 1 : d.scaleFactor);
    if (cells.some((c) => c.width < 240 || c.height < 160)) fail("screen");
    await ask(
      choose(
        "Bu sırayla dizilsin mi? Hata olursa taşınan pencereler yerinde kalır.",
        "Tile in this order? Already moved windows stay in place on failure.",
      ) +
        "\n" +
        (d.label || d.id) +
        "\n" +
        selected.map((i) => i.name).join("\n"),
    );
    ids.forEach((id) => find(id, "window"));
    entries.clear();
    const fresh = target
      .array()
      .max(100)
      .parse(JSON.parse(await windowCall({ action: "list" })));
    for (const it of selected)
      if (
        fresh.filter((v) =>
          Object.keys(it.data).every((k) => it.data[k] === v[k]),
        ).length !== 1
      )
        fail("stale");
    let moved = 0;
    try {
      for (const item of selected) {
        signal.throwIfAborted();
        const check = display();
        if (
          check?.id !== d.id ||
          JSON.stringify(
            grid(check.workArea, ids.length, mac ? 1 : check.scaleFactor),
          ) !== JSON.stringify(cells)
        )
          throw Error();
        if (
          (await windowCall({
            action: "place",
            target: item.data,
            bounds: cells[moved],
          })) !== "ok"
        )
          throw Error();
        moved++;
      }
    } catch {
      signal.throwIfAborted();
      return view(
        moved +
          "/" +
          ids.length +
          choose(
            " doğrulandı. İşlem durdu. Pencereleri kontrol et.",
            " verified. Stopped. Check the windows.",
          ),
      );
    }
    return done();
  }
  const queue = async () =>
    (await run("lpstat", "-W", "not-completed", "-o"))
      .split("\n")
      .filter(valid)
      .filter((line) => /^[\w.-]+-\d+\s/.test(line));
  if (
    ["focus", "minimize", "left", "right", "center", "full"].includes(action)
  ) {
    const item = find(req.id, "window");
    const moving = !["focus", "minimize"].includes(action);
    const d =
      req.display === undefined
        ? screen.getDisplayMatching(win.getBounds())
        : screen.getAllDisplays().find((d) => d.id === req.display);
    if (!d) fail("screen");
    const bounds = moving
      ? placement(d.workArea, action, mac ? 1 : d.scaleFactor)
      : undefined;
    await ask(
      action +
        " · " +
        item.name +
        (moving
          ? "\n" +
            (d.label || d.id) +
            " · " +
            bounds.width +
            " × " +
            bounds.height
          : ""),
    );
    find(req.id, "window");
    entries.clear();
    const reply = await windowCall({
      action: moving ? "place" : action,
      target: item.data,
      bounds,
    });
    if (reply !== "ok") fail("stale");
    return done();
  }
  if (action === "volume" || action === "route") {
    const item = find(req.id);
    if (!["stream", "sink"].includes(item.kind)) fail("invalid");
    const routing = action === "route",
      out = routing ? find(req.output, "sink") : undefined;
    if (routing ? item.kind !== "stream" || mac : req.level === undefined)
      fail("invalid");
    await ask(item.name + " → " + (routing ? out.name : req.level + "%"));
    const current = await getAudio();
    if (
      !current.find((s) => s.key === item.data.key) ||
      (out && !current.find((s) => s.key === out.data.key))
    )
      fail("stale");
    find(req.id);
    entries.clear();
    if (routing)
      await run(
        "pactl",
        "move-sink-input",
        String(item.data.index),
        String(out.data.index),
      );
    else if (mac)
      await run("osascript", "-e", "set volume output volume " + req.level);
    else
      await run(
        "pactl",
        item.kind === "sink" ? "set-sink-volume" : "set-sink-input-volume",
        String(item.data.index),
        req.level + "%",
      );
    await delay(180, undefined, { signal });
    const after = (await getAudio()).find((s) => s.key === item.data.key);
    if (
      !after ||
      (routing
        ? after.sink !== out.data.index
        : Math.abs(after.level - req.level) > 1)
    )
      fail("verify");
    return done();
  }
  if (action === "retry") {
    const item = find(req.id, "job");
    await ask(
      choose("Bekletilen işi sürdür?", "Resume the held print job?") +
        "\n" +
        item.name,
    );
    if (!(await queue()).includes(item.data.line)) fail("stale");
    find(req.id, "job");
    entries.clear();
    await run("lp", "-i", item.data.line.split(/\s/)[0], "-H", "resume");
    return accepted();
  }
  if (action === "setAlias" || action === "removeAlias") {
    const set = action === "setAlias",
      item = find(req.id, set ? "app" : "alias");
    const rows = await aliases(home);
    if (set) {
      const name = validAlias.safeParse(req.alias);
      if (
        !name.success ||
        rows.length >= 48 ||
        rows.some((r) => fold(r.name) === fold(name.data))
      )
        fail("alias");
      const st = await lstat(item.data.path);
      if (st.ino !== item.data.ino || st.mtimeMs !== item.data.time)
        fail("stale");
      const hash = await stamp(item.data.path);
      await ask(
        choose("Bu takma adı kaydet?", "Save this alias?") +
          "\n" +
          name.data +
          " → " +
          item.data.path,
      );
      if (hash !== (await stamp(item.data.path))) fail("stale");
      rows.push({ name: name.data, path: item.data.path, stamp: hash });
    } else {
      const i = rows.findIndex(
        (r) =>
          r.name === item.data.name &&
          r.path === item.data.path &&
          r.stamp === item.data.stamp,
      );
      if (i < 0) fail("stale");
      await ask(
        choose("Takma adı kaldır?", "Remove alias?") + "\n" + item.name,
      );
      rows.splice(i, 1);
    }
    find(req.id);
    signal.throwIfAborted();
    entries.clear();
    await saveAliases(home, rows);
    return done();
  }
  if (action === "launch") {
    const item = find(req.id, "app");
    await ask(
      choose("Uygulamayı aç?", "Open application?") + "\n" + item.data.path,
    );
    const st = await lstat(item.data.path);
    if (st.ino !== item.data.ino || st.mtimeMs !== item.data.time)
      fail("stale");
    find(req.id, "app");
    entries.clear();
    if (mac) await run("open", item.data.path);
    else await run("gio", "launch", item.data.path);
    return accepted();
  }
  entries.clear();
  if (action === "open") {
    const pick = await dialog.showOpenDialog(win, { properties: ["openFile"] });
    if (pick.canceled) fail("cancelled");
    const path = pick.filePaths[0];
    if (
      !/^\.(pdf|txt|md|csv|png|jpe?g|webp|docx|xlsx|pptx|wav|mp3|mp4)$/i.test(
        extname(path),
      ) ||
      !(await lstat(path)).isFile()
    )
      fail("invalid");
    await ask(
      choose("Varsayılan uygulamayla aç?", "Open with default application?") +
        "\n" +
        path,
    );
    if (await shell.openPath(path)) fail("open");
    return accepted();
  }
  if (action === "settings") {
    const option = req.panel ?? "main";
    const panel = {
      main: "",
      bluetooth: "com.apple.BluetoothSettings",
      display: "com.apple.Displays-Settings.extension",
      sound: "com.apple.Sound-Settings.extension",
      network: "com.apple.Network-Settings.extension",
      keyboard: "com.apple.Keyboard-Settings.extension",
      printers: "com.apple.Print-Scan-Settings.extension",
    }[option];
    await ask(
      choose("Sistem ayarlarını aç?", "Open system settings?") + " · " + option,
    );
    if (mac) await run("open", "x-apple.systempreferences:" + panel);
    else {
      const kde = {
        main: "",
        bluetooth: "kcm_bluetooth",
        display: "kcm_kscreen",
        sound: "kcm_pulseaudio",
        network: "kcm_networkmanagement",
        keyboard: "kcm_keyboard",
        printers: "kcm_printer_manager",
      }[option];
      const plasma = /kde/i.test(process.env.XDG_CURRENT_DESKTOP || "");
      const sub = plasma ? kde : option === "main" ? "" : option;
      await run(
        plasma ? "systemsettings" : "gnome-control-center",
        ...(sub ? [sub] : []),
      );
    }
    return accepted();
  }
  await ask(
    choose(
      "Bu yerel sistem bilgilerini göster?",
      "Show local system information?",
    ) +
      " · " +
      action,
  );
  if (action === "aliases")
    for (const r of await aliases(home))
      add("alias", r.name + " → " + basename(r.path), r);
  if (action === "windows") {
    const rows = target
      .array()
      .max(100)
      .parse(JSON.parse(await windowCall({ action: "list" })));
    for (const r of rows)
      if (r.pid !== process.pid && r.app !== "Talon")
        add(
          "window",
          r.app + " · " + r.title + " · " + r.width + "×" + r.height,
          r,
        );
  }
  if (action === "audio")
    for (const s of await getAudio())
      add(
        s.kind,
        s.name + (s.level === undefined ? "" : " · " + s.level + "%"),
        s,
      );
  if (action === "printers" || action === "readiness") {
    try {
      for (const line of (await run("lpstat", "-p", "-d")).split("\n"))
        if (line) info(line);
      for (const line of await queue()) add("job", line, { line });
      if (action === "printers") {
        const options = await run("lpoptions").catch(() => "");
        for (const option of options.match(
          /(?:^|\s)(?:copies|media|PageSize|ColorModel|print-color-mode|sides|printer-state|printer-is-accepting-jobs)=[^\s]+/gi,
        ) || [])
          info(option.trim());
        const details = await run("lpoptions", "-l").catch(() => "");
        for (const line of details
          .split("\n")
          .filter((v) =>
            /^(PageSize|ColorModel|Duplex|OutputMode)\//i.test(v),
          )) {
          const current = line.match(/\*([^\s]+)/);
          if (current) info(line.split("/")[0] + " · " + current[1]);
        }
      }
    } catch {
      if (action === "printers") fail("printers");
      info(choose("Yazıcı kuyruğu sorgulanamadı.", "Print queue unavailable."));
    }
    if (action === "readiness") {
      info(
        choose(
          "Kaydedilmemiş belgeler ve aktarımlar otomatik doğrulanamaz. Yeniden başlatma yapılmaz.",
          "Unsaved documents and transfers require manual review. No reboot is triggered.",
        ),
      );
      for (const value of (await run("ps", "-A", "-o", "comm="))
        .split("\n")
        .map(basenameSafe)
        .filter((v) =>
          /ffmpeg|rsync|scp|curl|wget|backup|libreoffice|soffice|pages|numbers|keynote/i.test(
            v,
          ),
        ))
        info(value);
    }
  }
  if (action === "apps" || action === "startup") {
    const apps = action === "apps";
    const paths = apps
      ? roots
      : mac
        ? ["/Library/LaunchAgents", join(homedir(), "Library/LaunchAgents")]
        : ["/etc/xdg/autostart", join(homedir(), ".config/autostart")];
    for (const dir of paths) {
      for (const file of (await readdir(dir).catch(() => [])).sort()) {
        if (list.length >= 150) break;
        if (
          !valid(file) ||
          file.startsWith(".") ||
          !file.endsWith(mac ? (apps ? ".app" : ".plist") : ".desktop")
        )
          continue;
        const path = join(dir, file),
          st = await lstat(path).catch(() => null);
        if (
          !st ||
          st.isSymbolicLink() ||
          !(mac && apps ? st.isDirectory() : st.isFile())
        )
          continue;
        if (apps) add("app", file, { path, ino: st.ino, time: st.mtimeMs });
        else info(file);
      }
    }
  }
  if (action === "resources") {
    info(
      cpus().length +
        " CPU · " +
        Math.round(freemem() / 1048576) +
        " / " +
        Math.round(totalmem() / 1048576) +
        " MiB",
    );
    const rows = (await run("ps", "-A", "-o", "pid=,pcpu=,rss=,comm="))
      .split("\n")
      .map((s) => s.trim().match(/^(\d+)\s+([0-9.,]+)\s+(\d+)\s+(.+)$/))
      .filter(Boolean);
    for (const r of rows
      .sort((a, b) => parseFloat(b[2]) - parseFloat(a[2]))
      .slice(0, 30))
      info(
        basenameSafe(r[4]) +
          " · PID " +
          r[1] +
          " · " +
          r[2] +
          "% CPU · " +
          Math.round(Number(r[3]) / 1024) +
          " MiB",
      );
  }
  if (action === "devices") {
    for (const d of await usbList(mac, run).catch(() => []))
      add("usb", "USB · " + d.name + " · " + (d.mount || d.volume), d);
    for (const line of (mac
      ? await run("diskutil", "list", "external")
      : await run("lsblk", "-o", "NAME,SIZE,TYPE,TRAN,RM,MOUNTPOINT")
    ).split("\n"))
      info(line);
  }
  if (action === "disks") {
    for (const dir of ["/", homedir()]) {
      const stat = await statfs(dir);
      info(
        (dir === "/" ? "/" : "~") +
          " · " +
          Math.round((stat.bavail * stat.bsize) / 1073741824) +
          " / " +
          Math.round((stat.blocks * stat.bsize) / 1073741824) +
          " GiB",
      );
    }
  }
  return view(
    list.length ? String(list.length) : choose("Kayıt yok.", "No entries."),
  );
}
const basenameSafe = (value) => basename(value.trim());
