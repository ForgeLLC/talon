import { safeStorage, app } from "electron";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { access, readFile, writeFile, rename, rm } from "node:fs/promises";
import { notes } from "./personal.ts";
import { probe } from "../../runtime/discover.cjs";
export async function personal(
  req,
  { home, model, confirm, fail, signal, choose, studio },
) {
  if (req.action === "discover") {
    const results = await Promise.all([
      probe("Ollama", 11434),
      probe("LM Studio", 1234),
    ]);
    signal.throwIfAborted();
    return results
      .map(
        (s) =>
          s.name +
          " · " +
          s.url +
          "\n" +
          (s.models.join("\n") ||
            choose(
              "Model yok veya servis yanıt vermedi.",
              "No models or service unavailable.",
            )),
      )
      .join("\n\n");
  }
  if (req.action === "diagnose") {
    const mac = process.platform === "darwin";
    const tools = [
      ["Whisper Base", model ?? join(home, "ggml-base.bin")],
      ["Whisper CLI", join(process.resourcesPath, "whisper-cli")],
      ["Chrome MV3", join(process.resourcesPath, "extension", "manifest.json")],
      [
        mac ? "Vision" : "Tesseract",
        mac ? join(process.resourcesPath, "talon-ocr") : "/usr/bin/tesseract",
      ],
      [
        mac ? "AX" : "AT-SPI",
        mac
          ? join(process.resourcesPath, "talon-access")
          : "/usr/lib/python3/dist-packages/pyatspi",
      ],
      ...(mac
        ? []
        : [
            ["xdotool", "/usr/bin/xdotool"],
            ["RemoteDesktop", join(process.resourcesPath, "talon-action")],
          ]),
    ];
    const lines = await Promise.all(
      tools.map(
        async ([label, path]) =>
          label +
          " · " +
          (await access(path).then(
            () => choose("Dosya var", "File present"),
            () => choose("Bulunamadı", "Missing"),
          )),
      ),
    );
    return [
      "Talon " +
        app.getVersion() +
        " · " +
        process.platform +
        " " +
        process.arch,
      studio.offline
        ? choose("Çevrimdışı kilit açık", "Offline lock on")
        : choose("Çevrimdışı kilit kapalı", "Offline lock off"),
      ...lines,
    ].join("\n");
  }
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" &&
      safeStorage.getSelectedStorageBackend() === "basic_text")
  )
    fail("keyring");
  const file = join(home, "notes.enc");
  let rows = [];
  try {
    rows = notes.parse(
      JSON.parse(safeStorage.decryptString(await readFile(file))),
    );
  } catch (e) {
    if (e.code !== "ENOENT") fail("keyring");
  }
  if (req.action === "list") return JSON.stringify(rows);
  if (req.id && !rows.some((r) => r.id === req.id)) fail("invalid");
  if (req.action === "save") {
    if (!req.id && rows.length >= 64) fail("full");
    await confirm(
      choose(
        "Bu tercihi yalnızca bu cihazda kaydet?",
        "Save this preference on this device?",
      ) +
        "\n" +
        req.value,
    );
    rows = rows.filter((r) => r.id !== req.id);
    rows.unshift({
      id: req.id ?? randomUUID(),
      at: Date.now(),
      value: req.value,
    });
  } else {
    await confirm(
      choose("Seçili not silinsin mi?", "Delete the selected note?"),
    );
    rows = rows.filter((r) => r.id !== req.id);
  }
  signal.throwIfAborted();
  const temp = file + randomUUID();
  try {
    await writeFile(
      temp,
      safeStorage.encryptString(JSON.stringify(notes.parse(rows))),
      { flag: "wx", mode: 0o600 },
    );
    signal.throwIfAborted();
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
  return JSON.stringify(rows);
}
