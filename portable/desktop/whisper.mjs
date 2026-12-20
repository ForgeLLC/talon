import { join } from "node:path";
import { constants } from "node:fs";
import { open, rename, rm, stat, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
export const packs = {
  base: {
    file: "ggml-base.bin",
    digest: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    max: 150000000,
  },
  turbo: {
    file: "ggml-large-v3-turbo-q5_0.bin",
    digest: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
    max: 600000000,
  },
};
export async function currentPack(home) {
  return (await readFile(join(home, "whisper-choice"), "utf8").catch(
    () => "",
  )) === "turbo"
    ? "turbo"
    : "base";
}
export async function packStatus(root, home) {
  const size = async (file) => (await stat(file).catch(() => null))?.size ?? 0;
  const data = { active: await currentPack(home) };
  for (const [name, p] of Object.entries(packs)) {
    const path = join(root, p.file);
    data[name] = {
      installed: await size(path),
      partial: await size(path + ".part"),
    };
  }
  return data;
}
export async function obtain(path, pack, url, send, signal) {
  const tmp = path + ".part",
    flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW;
  const handle = await open(tmp, flags, 0o600);
  let invalid = false;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) throw Error("download");
    let bytes = info.size;
    if (bytes >= pack.max) {
      await handle.truncate(0);
      bytes = 0;
    }
    signal.throwIfAborted();
    const res = await send(url, {
      signal,
      headers: bytes ? { Range: "bytes=" + bytes + "-" } : {},
    });
    if (res.status === 416) {
      invalid = true;
      throw Error("download");
    }
    if (!res.ok || !res.body) throw Error("download");
    let total;
    if (res.status === 206) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        res.headers.get("content-range") ?? "",
      );
      if (
        !range ||
        Number(range[1]) !== bytes ||
        Number(range[2]) + 1 !== Number(range[3])
      )
        throw Error("download");
      total = Number(range[3]);
    } else if (res.status === 200) {
      total = Number(res.headers.get("content-length")) || undefined;
      await handle.truncate(0);
      bytes = 0;
    } else throw Error("download");
    if (total > pack.max) throw Error("download");
    for await (const block of res.body) {
      signal.throwIfAborted();
      if (bytes + block.length > pack.max) {
        invalid = true;
        throw Error("download");
      }
      let i = 0;
      while (i < block.length) {
        const { bytesWritten } = await handle.write(
          block,
          i,
          block.length - i,
          bytes,
        );
        if (!bytesWritten) throw Error("download");
        bytes += bytesWritten;
        i += bytesWritten;
      }
    }
    if (total && total !== bytes) throw Error("download");
    await handle.sync();
    const hash = createHash("sha256");
    for await (const block of handle.createReadStream({
      start: 0,
      autoClose: false,
    })) {
      signal.throwIfAborted();
      hash.update(block);
    }
    if (hash.digest("hex") !== pack.digest) {
      invalid = true;
      throw Error("download");
    }
    signal.throwIfAborted();
    await rename(tmp, path);
  } finally {
    await handle.close();
    if (invalid) await rm(tmp, { force: true });
  }
}
export async function selectPack(
  name,
  { root, home, version, send, confirm, choose, offline, signal },
) {
  const p = packs[name],
    path = join(root, p.file);
  const installed = (await packStatus(root, home))[name].installed;
  if (!installed) {
    if (offline) throw Error("offline");
    const url =
      name === "base"
        ? "https://github.com/ForgeLLC/talon/releases/download/v" +
          version +
          "/" +
          p.file
        : "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/" + p.file;
    await confirm(
      choose("İndir ve etkinleştir?", "Download and activate?") +
        "\n" +
        url +
        "\n" +
        (name === "base" ? "148 MB" : "~574 MB"),
    );
    await obtain(path, p, url, send, signal);
  }
  signal.throwIfAborted();
  const saved = join(home, "whisper-choice"),
    tmp = saved + randomUUID();
  try {
    await writeFile(tmp, name, { flag: "wx", mode: 0o600 });
    await rename(tmp, saved);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
  return path;
}
let worker, timer;
export function releaseVoice() {
  clearTimeout(timer);
  const child = worker;
  worker = undefined;
  if (child) child.kill();
}
export function decode(exe, path, wav, lang, signal) {
  signal.throwIfAborted();
  clearTimeout(timer);
  if (!worker) {
    const child = (worker = spawn(exe, [path], {
      shell: false,
      stdio: ["pipe", "pipe", "ignore"],
    }));
    child.once("close", () => {
      if (worker === child) worker = undefined;
    });
    child.stdin.on("error", () => child.kill());
  }
  const child = worker;
  return new Promise((resolve, reject) => {
    let buf = "";
    function done(result) {
      child.off("close", fail);
      child.off("error", fail);
      child.stdout.off("data", ondata);
      signal.removeEventListener("abort", fail);
      if (result === undefined) {
        releaseVoice();
        reject(Error("audio"));
        return;
      }
      timer = setTimeout(releaseVoice, 90000);
      timer.unref();
      resolve(result);
    }
    const fail = () => done();
    function ondata(bytes) {
      buf += bytes.toString("latin1");
      if (buf.length > 256000) return fail();
      if (buf.includes("\n"))
        done(Buffer.from(buf.split("\n")[0], "latin1").toString().trim());
    }
    child.once("error", fail);
    child.once("close", fail);
    child.stdout.on("data", ondata);
    signal.addEventListener("abort", fail, { once: true });
    child.stdin.write(lang + " " + (wav.length - 44) / 2 + "\n");
    child.stdin.write(wav.subarray(44));
  });
}
