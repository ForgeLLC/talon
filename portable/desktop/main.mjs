import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session as browserSession,
  desktopCapturer,
  screen,
} from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { access, writeFile, readFile, rename, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { generateText } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { approvedDocument, session } from "../../runtime/bridge/jobs.mjs";
import { checkAudio } from "../../runtime/wav";
import { ipc, parseSteps } from "./shared";
import { z } from "zod";
app.setName("Talon");
const home = app.getPath("userData"),
  model = join(home, "ggml-base.bin"),
  prefs = join(home, "preferences.json");
const index = join(__dirname, "index.html"),
  url = pathToFileURL(index).href;
const smoke = process.argv.includes("--talon-smoke");
const expected =
  "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe";
let win,
  active,
  language = "en",
  dark = true;
const choose = (tr, en) => (language === "tr" ? tr : en);
const fail = (key) => {
  throw Error(key);
};
async function hasModel() {
  try {
    await access(model);
    return true;
  } catch {
    return false;
  }
}
function native(executable, args, input, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      signal,
      timeout: 90000,
      stdio: ["pipe", "pipe", "ignore"],
      shell: false,
    });
    let output = Buffer.alloc(0);
    child.once("error", reject);
    child.stdout.on("data", (data) => {
      if (output.length + data.length > 256000) {
        child.kill();
        return;
      }
      output = Buffer.concat([output, data]);
    });
    child.once("close", (code) =>
      code === 0 ? resolve(output.toString().trim()) : reject(Error("native")),
    );
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}
async function confirm(message) {
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    buttons: [choose("Vazgeç", "Cancel"), choose("Devam", "Continue")],
    cancelId: 0,
    defaultId: 0,
    message,
  });
  if (response !== 1) fail("cancelled");
}
async function install(signal) {
  await confirm(
    choose(
      "GitHub’dan Whisper Base indirilsin mi? Yaklaşık 148 MB.",
      "Download Whisper Base from GitHub? About 148 MB.",
    ),
  );
  const link =
    "https://github.com/ForgeLLC/talon/releases/download/v" +
    app.getVersion() +
    "/ggml-base.bin";
  const response = await fetch(link, { signal });
  if (!response.ok || !response.body) fail("download");
  const temp = model + ".part";
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    await writeFile(temp, "", { mode: 0o600, flag: "wx" });
    for await (const block of response.body) {
      bytes += block.length;
      if (bytes > 160000000) fail("download");
      hash.update(block);
      await writeFile(temp, block, { flag: "a" });
    }
    if (hash.digest("hex") !== expected) fail("download");
    signal.throwIfAborted();
    await rename(temp, model);
  } finally {
    await rm(temp, { force: true });
  }
  return choose("Whisper hazır.", "Whisper is ready.");
}
async function local(req, signal) {
  const steps = parseSteps(req.text);
  if (req.preview) return choose("Önizleme · ", "Preview · ") + req.text;
  if (steps.some((s) => ["calculator", "editor"].includes(s.action)))
    await confirm(
      choose("Uygulamaları aç?\n", "Open applications?\n") + req.text,
    );
  let doc;
  if (steps.some((s) => s.action === "document")) {
    const pick = await dialog.showOpenDialog(win, {
      properties: ["openFile"],
      filters: [{ name: "Text", extensions: ["txt", "md", "csv"] }],
    });
    if (pick.canceled) fail("cancelled");
    doc = await approvedDocument(pick.filePaths[0]);
  }
  signal.throwIfAborted();
  const jobs = session(new Set(steps.map((s) => s.action)), doc);
  const cancel = () => jobs.close();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const task = await jobs.call("talon_run_task", { steps });
    const result = await jobs.wait(task.id);
    if (result.status !== "completed")
      return (
        choose("Durdu · Tamamlanan adım ", "Stopped · Completed steps ") +
        result.at +
        "/" +
        result.total
      );
    return result.results
      .map((r) =>
        r.platform
          ? r.platform +
            " · " +
            r.processors +
            " CPU · " +
            r.freeMiB +
            choose(" MiB boş RAM", " MiB free RAM")
          : r.sha256
            ? r.lines +
              choose(" satır · ", " lines · ") +
              r.bytes +
              " B · SHA-256 " +
              r.sha256
            : r.waited
              ? r.waited + " ms"
              : choose("Açma isteği iletildi.", "Launch requested."),
      )
      .join("\n");
  } finally {
    signal.removeEventListener("abort", cancel);
    jobs.close();
  }
}
async function run(req, signal) {
  if (req.type === "install") return install(signal);
  if (req.type === "local") return local(req, signal);
  if (req.type === "audio") {
    const wav = Buffer.from(req.wav, "base64");
    checkAudio(wav);
    if (!(await hasModel())) fail("model");
    const text = await native(
      join(process.resourcesPath, "whisper-cli"),
      ["-m", model, "-l", req.lang, "-nt", "-np", "-ng", "-of", "transcript", "-f", "-"],
      wav,
      signal,
    ).catch(() => fail("audio"));
    return text || fail("audio");
  }
  if (req.type === "ocr") {
    await confirm(
      choose(
        "Etkin ekrandan tek kareyi cihazda oku?",
        "Read one frame of the current display on this device?",
      ),
    );
    signal.throwIfAborted();
    const display = screen.getDisplayMatching(win.getBounds());
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 2560, height: 1600 },
    });
    const src =
      sources.find((s) => s.display_id === String(display.id)) ??
      (sources.length === 1 ? sources[0] : null);
    if (!src || src.thumbnail.isEmpty()) fail("screen");
    const mac = process.platform === "darwin";
    const text = await native(
      mac ? join(process.resourcesPath, "talon-ocr") : "/usr/bin/tesseract",
      mac
        ? []
        : ["stdin", "stdout", "-l", language === "tr" ? "tur+eng" : "eng"],
      src.thumbnail.toPNG(),
      signal,
    ).catch(() => fail("ocr"));
    return text.slice(0, 16000) || fail("screen");
  }
  if (req.type === "chat") {
    const p = req.target;
    await confirm(
      choose(
        "Bu metin şu adrese gönderilsin mi?\n",
        "Send this text to the following endpoint?\n",
      ) +
        p.url +
        "\n\n" +
        req.text,
    );
    signal.throwIfAborted();
    const opts = {
      baseURL: p.url,
      apiKey: req.key || "local",
      fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
    };
    const llm =
      p.protocol === "anthropic"
        ? createAnthropic(opts)(p.model)
        : p.protocol === "google"
          ? createGoogleGenerativeAI(opts)(p.model)
          : p.protocol === "openai"
            ? createOpenAI(opts).responses(p.model)
            : createOpenAICompatible({ ...opts, name: "talon" })(p.model);
    const answer = await generateText({
      model: llm,
      prompt: req.text,
      maxOutputTokens: 2048,
      maxRetries: 0,
      abortSignal: signal,
    }).catch(() => fail("chat"));
    return answer.text.slice(0, 24000) || fail("chat");
  }
  fail("invalid");
}
function resize(expanded) {
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const width = Math.min(area.width, expanded ? 680 : 242),
    height = Math.min(area.height, expanded ? 568 : 70);
  const old = win.getBounds();
  const x = Math.max(
    area.x,
    Math.min(
      area.x + area.width - width,
      Math.round(old.x + (old.width - width) / 2),
    ),
  );
  const y = Math.max(area.y, Math.min(area.y + area.height - height, old.y));
  win.setBounds({ x, y, width, height });
}
app
  .whenReady()
  .then(async () => {
    const area = screen.getPrimaryDisplay().workArea;
    language = app.getLocale().startsWith("tr") ? "tr" : "en";
    try {
      const saved = z
        .object({ language: z.enum(["tr", "en"]), dark: z.boolean() })
        .parse(JSON.parse(await readFile(prefs, "utf8")));
      language = saved.language;
      dark = saved.dark;
    } catch {}
    const ses = browserSession.defaultSession;
    ses.setPermissionRequestHandler((wc, perm, callback, details) =>
      callback(
        wc === win?.webContents &&
          wc.getURL() === url &&
          perm === "media" &&
          details.mediaTypes?.length === 1 &&
          details.mediaTypes[0] === "audio",
      ),
    );
    win = new BrowserWindow({
      width: 242,
      height: 70,
      x: Math.round(area.x + (area.width - 242) / 2),
      y: area.y + 18,
      frame: false,
      resizable: false,
      alwaysOnTop: true,
      show: false,
      backgroundColor: "#0c1017",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(__dirname, "preload.cjs"),
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.on("closed", () => {
      active?.abort();
      app.quit();
    });
    ipcMain.handle("talon", async (event, data) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== url
      )
        return { ok: false, error: "invalid" };
      if (smoke && data === "test-passed") {
        console.log("TALON_SMOKE_OK");
        app.exit(0);
        return;
      }
      const checked = ipc.safeParse(data);
      if (!checked.success) return { ok: false, error: "invalid" };
      const req = checked.data;
      let controller;
      try {
        let value = "";
        if (req.type === "settings")
          value = {
            language,
            dark,
            platform: process.platform,
            installed: await hasModel(),
            smoke,
          };
        else if (req.type === "save") {
          await writeFile(
            prefs,
            JSON.stringify({ language: req.language, dark: req.dark }),
            { mode: 0o600 },
          );
          language = req.language;
          dark = req.dark;
        } else if (req.type === "quit") win.close();
        else if (req.type === "resize") resize(req.expanded);
        else if (req.type === "stop") active?.abort();
        else {
          if (active) fail("busy");
          controller = active = new AbortController();
          value = await run(
            req,
            AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
          );
        }
        return { ok: true, value };
      } catch (e) {
        return {
          ok: false,
          error: controller?.signal.aborted ? "cancelled" : e.message,
        };
      } finally {
        if (controller && controller === active) active = undefined;
      }
    });
    await win.loadFile(index);
    if (smoke) setTimeout(() => app.exit(1), 20000);
    else win.showInactive();
  })
  .catch(() => app.exit(1));
