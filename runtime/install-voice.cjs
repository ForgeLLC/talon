const { createHash } = require("node:crypto");
const { join } = require("node:path");
const { mkdtemp, rename, rm, stat } = require("node:fs/promises");
const { createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");
const { execFile } = require("node:child_process");
const extract = require("node:util").promisify(execFile);
const packs = new Map([
  [
    "voice",
    [
      "cpu-base",
      135149677,
      "485b569a24f6854a573339f1eca1a665cb708c40aef44dee3848d0e162cd5ee4",
      "base.bin",
      "whisper-cli.exe",
    ],
  ],
  [
    "gpu",
    [
      "nvidia-turbo",
      992280625,
      "c172518379ee8df9dbe998dbc95e71b2a580cf02618ac1cb9f53209028018037",
      "turbo.bin",
      "listener.exe",
    ],
  ],
]);
async function install(kind, signal) {
  const [name, length, digest, model, exe] = packs.get(kind);
  const temp = await mkdtemp(join(process.cwd(), ".whisper-"));
  try {
    const file = join(temp, "pack.zip");
    const url =
      "https://github.com/ForgeLLC/talon/releases/download/v0.13.0/Talon-v0.13.0-windows-x64-whisper-" +
      name +
      ".zip";
    const res = await fetch(url, { signal });
    if (
      !res.ok ||
      !res.body ||
      Number(res.headers.get("content-length")) !== length
    )
      throw Error("download");
    const hash = createHash("sha256");
    let bytes = 0,
      prev = -1;
    await pipeline(
      res.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > length) throw Error("size");
          hash.update(chunk);
          const pct = Math.floor((bytes / length) * 100);
          if (pct !== prev) {
            console.log(pct);
            prev = pct;
          }
          yield chunk;
        }
      },
      createWriteStream(file, { flags: "wx" }),
      { signal },
    );
    if (bytes !== length || hash.digest("hex") !== digest)
      throw Error("integrity");
    signal.throwIfAborted();
    await extract(
      join(process.env.SystemRoot, "System32", "tar.exe"),
      ["-xf", file, "-C", temp],
      { windowsHide: true, timeout: 240000, signal },
    );
    const dir = join(temp, "engine", kind);
    for (const entry of [
      model,
      exe,
      "whisper.dll",
      "ggml.dll",
      "ggml-cpu.dll",
      "ggml-base.dll",
    ]) {
      const info = await stat(join(dir, entry));
      if (!info.isFile() || !info.size) throw Error("invalid");
    }
    signal.throwIfAborted();
    await rename(dir, join(process.cwd(), kind));
  } finally {
    await rm(temp, { force: true, recursive: true, maxRetries: 4 });
  }
}
const controller = new AbortController();
process.stdin.once("data", () => controller.abort());
process.stdin.once("end", () => controller.abort());
process.stdin.resume();
install(
  process.argv[1],
  AbortSignal.any([controller.signal, AbortSignal.timeout(3600000)]),
)
  .catch((e) => {
    process.exitCode = controller.signal.aborted
      ? 2
      : ["EACCES", "EPERM", "ENOTEMPTY", "EEXIST"].includes(e.code)
        ? 3
        : e.code === "ENOSPC"
          ? 4
          : 1;
  })
  .finally(() => process.stdin.pause());
