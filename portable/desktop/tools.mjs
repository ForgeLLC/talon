import {
  researchURL,
  sourceRequestAllowed,
  sourceVerified,
} from "./browser.ts";
import { recordNavigation } from "./receipts-store.mjs";
import { stopReport, receiveReport, openReport } from "./browser-report.mjs";
import { gridPage } from "./grid.mjs";
import { BrowserWindow, dialog, screen, session } from "electron";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { writeFile, readFile, rename, rm } from "node:fs/promises";
import { z } from "zod";
import { address, pageTool } from "./browser-page.mjs";
const researchWindows = new WeakSet();
const windows = new Map();
let selected, overlay;
export function clearMark() {
  if (overlay && !overlay.isDestroyed()) overlay.destroy();
  overlay = undefined;
}
export function closeTools() {
  stopReport();
  for (const w of windows.values()) if (!w.isDestroyed()) w.destroy();
  windows.clear();
  selected = undefined;
  if (overlay && !overlay.isDestroyed()) overlay.destroy();
}
const history = z
  .array(
    z.strictObject({
      time: z.number(),
      text: z.string().max(600),
      ok: z.boolean(),
    }),
  )
  .max(50);
export async function tools(
  req,
  { win, signal, home, choose, confirm, fail, studio },
) {
  if (req.type === "history" || req.type === "log") {
    const file = join(home, "local-commands.json");
    if (req.clear) {
      await rm(file, { force: true });
      return choose("Geçmiş temizlendi.", "History cleared.");
    }
    let rows = [];
    try {
      rows = history.parse(JSON.parse(await readFile(file, "utf8")));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    if (req.type === "log") {
      rows.unshift({ time: Date.now(), text: req.text, ok: req.ok });
      const tmp = file + randomUUID();
      await writeFile(tmp, JSON.stringify(rows.slice(0, 50)), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(tmp, file);
      return "";
    }
    return (
      rows
        .map(
          (row) =>
            new Date(row.time).toLocaleString() +
            " · " +
            (row.ok
              ? choose("Tamamlandı", "Done")
              : choose("Durdu", "Stopped")) +
            " · " +
            row.text,
        )
        .join("\n") || choose("Geçmiş boş.", "No history.")
    );
  }
  if (req.type === "export") {
    const out = await dialog.showSaveDialog(win, {
      defaultPath: "Talon.txt",
      filters: [{ name: "Text", extensions: ["txt", "md"] }],
    });
    if (out.canceled) fail("cancelled");
    signal.throwIfAborted();
    if (!/\.(txt|md)$/i.test(out.filePath)) fail("invalid");
    await writeFile(out.filePath, req.text, {
      flag: "wx",
      mode: 0o600,
      signal,
    }).catch(() => fail("file"));
    return choose("Kaydedildi.", "Saved.");
  }
  if (req.type === "mark") {
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    const display =
      req.display === undefined
        ? screen.getDisplayMatching(win.getBounds())
        : screen.getAllDisplays().find((d) => d.id === req.display);
    if (!display) fail("screen");
    const layer = (overlay = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      focusable: false,
      skipTaskbar: true,
      show: false,
      alwaysOnTop: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
      },
    }));
    layer.setIgnoreMouseEvents(true);
    const close = () => {
      if (!layer.isDestroyed()) layer.destroy();
    };
    const text = req.text.replace(
      /[<>&]/g,
      (c) => "&#" + c.charCodeAt(0) + ";",
    );
    const html =
      req.grid !== undefined
        ? gridPage(req.grid)
        : `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>body{margin:0;display:grid;place-items:center;height:100vh}div{border:3px solid #91c5ff;border-radius:16px;width:30vw;height:22vh;box-shadow:0 0 0 2px #0c1017}p{background:#0c1017;color:#f3f7ff;font:18px system-ui;padding:10px;overflow-wrap:anywhere;margin:0;border-radius:12px}</style><div><p>${text || "Talon"}</p></div>`;
    try {
      await layer.loadURL(
        "data:text/html;charset=utf-8," + encodeURIComponent(html),
      );
      signal.throwIfAborted();
      layer.showInactive();
      if (req.grid !== undefined) {
        setTimeout(close, 12000);
        return choose("Izgara · 12 saniye", "Grid · 12 seconds");
      }
      setTimeout(close, 4500);
      return choose(
        "İşaret 4,5 saniye görünür.",
        "Highlight visible for 4.5 seconds.",
      );
    } catch (e) {
      close();
      throw e;
    }
  }
  if (req.type !== "browser") fail("invalid");
  if (req.action === "connect") {
    await confirm(
      choose(
        "Chrome uzantısından tek bir yerel rapor almak için 90 saniyelik kod oluştur?",
        "Create a 90-second code to receive one report from the Chrome extension locally?",
      ),
    );
    return (await openReport(signal)).code;
  }
  if (req.action === "disconnect") {
    stopReport();
    return "";
  }
  if (req.action === "receive") return receiveReport();
  if (req.action === "list")
    return JSON.stringify(
      [...windows]
        .filter(([, w]) => !w.isDestroyed())
        .map(([id, w]) => ({
          id,
          title: w.webContents.getTitle().slice(0, 120),
          origin: address(w.webContents.getURL())
            ? new URL(w.webContents.getURL()).origin
            : "",
          active: id === selected,
        })),
    );
  if (req.action === "open" || req.action === "research") {
    const research = req.action === "research";
    if (windows.size >= 8) fail("browser");
    const url = research ? researchURL(req.text) : address(req.text);
    if (!url) fail("invalid");
    await confirm(
      (research
        ? choose(
            "Bu doğrulanmamış kaynağın tam adresini siteye gönderip ayrı tarayıcıda aç?",
            "Send the full URL to this unverified source and open it in the isolated browser?",
          )
        : choose("Ayrı tarayıcıda aç?", "Open in isolated browser?")) +
        "\n" +
        url,
    );
    signal.throwIfAborted();
    const id = randomUUID();
    const ses = session.fromPartition("talon-" + randomUUID());
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on("will-download", (e) => e.preventDefault());
    ses.webRequest.onBeforeRequest((details, cb) =>
      cb({
        cancel: research
          ? !["GET", "HEAD"].includes(details.method) ||
            !sourceRequestAllowed(
              url,
              details.url,
              details.resourceType === "mainFrame",
            )
          : !address(details.url),
      }),
    );
    const browser = new BrowserWindow({
      show: !research,
      width: 1040,
      height: 740,
      autoHideMenuBar: true,
      webPreferences: {
        sandbox: true,
        webSecurity: true,
        contextIsolation: true,
        nodeIntegration: false,
        session: ses,
      },
    });
    browser.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    if (research) researchWindows.add(browser);
    windows.set(id, browser);
    selected = id;
    browser.on("focus", () => {
      if (windows.has(id)) selected = id;
    });
    browser.on("closed", () => {
      windows.delete(id);
      if (selected === id) selected = undefined;
    });
    const wc = browser.webContents,
      stop = () => {
        if (!wc.isDestroyed()) wc.stop();
      };
    let responseStatus = 0;
    wc.on("did-navigate", (_event, target, status) => {
      responseStatus = status;
      if (status >= 200 && status < 400 && address(target))
        void recordNavigation(
          home,
          typeof studio === "function"
            ? studio()
            : (studio ?? { history: false }),
          target,
        );
    });
    signal.addEventListener("abort", stop, { once: true });
    try {
      await wc.loadURL(url);
      signal.throwIfAborted();
      if (research) {
        if (!sourceVerified(url, wc.getURL(), responseStatus)) fail("browser");
        browser.show();
      }
      return wc.getURL();
    } catch (e) {
      if (!browser.isDestroyed()) browser.destroy();
      throw e;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }
  const current = req.id ?? selected;
  const browser = windows.get(current);
  if (!browser || browser.isDestroyed()) fail("browser");
  if (
    researchWindows.has(browser) &&
    ["apply", "fill", "press", "follow", "pages"].includes(req.action)
  )
    fail("browser");
  if (req.action === "select") {
    selected = current;
    browser.show();
    browser.focus();
    return browser.webContents.getURL();
  }
  if (current !== selected) fail("browser");
  const wc = browser.webContents;
  if (req.action === "close") {
    browser.destroy();
    return choose("Kapatıldı.", "Closed.");
  }
  if (req.action === "find") {
    if (!req.text.trim()) fail("invalid");
    wc.findInPage(req.text);
    browser.show();
    return wc.getURL();
  }

  if (req.action === "reload") {
    wc.reload();
    return choose("Yenileme istendi.", "Reload requested.");
  }
  if (["zoomIn", "zoomOut", "reset"].includes(req.action)) {
    const next =
      req.action === "reset"
        ? 1
        : Math.max(
            0.5,
            Math.min(
              2,
              wc.getZoomFactor() + (req.action === "zoomIn" ? 0.1 : -0.1),
            ),
          );
    wc.setZoomFactor(next);
    return Math.round(wc.getZoomFactor() * 100) + "%";
  }
  if (["back", "forward"].includes(req.action)) {
    const nav = wc.navigationHistory;
    if (req.action === "back" && nav.canGoBack()) nav.goBack();
    else if (req.action === "forward" && nav.canGoForward()) nav.goForward();
    else fail("browser");
    return choose("Gezinme istendi.", "Navigation requested.");
  }
  let stable = true;
  const changed = () => {
    stable = false;
  };
  wc.on("did-start-navigation", changed);
  try {
    return await pageTool(req, {
      wc,
      signal,
      choose,
      confirm,
      fail,
      alive: () =>
        stable && current === selected && windows.get(current) === browser,
    });
  } finally {
    if (!wc.isDestroyed()) wc.off("did-start-navigation", changed);
  }
}
