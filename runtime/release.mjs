import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { readdir, unlink, rename } from "node:fs/promises";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile, lstat, realpath, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, resolve, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
const channel = z.enum(["preview", "stable"]);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const bundle = z
  .object({
    channel,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    files: z.record(z.string(), hash),
  })
  .strict();
const signed = z
  .object({
    manifest: z.string().max(200000),
    signature: z.string().base64().max(100),
  })
  .strict();
async function inventory(root) {
  const files = ["Talon.exe"];
  async function walk(dir) {
    for (const entry of await readdir(join(root, dir), {
      withFileTypes: true,
    })) {
      if (entry.isSymbolicLink()) throw Error("Bağlantı kabul edilmez");
      const name = dir + "/" + entry.name;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.push(name);
      else throw Error("Dosya türü geçersiz");
    }
  }
  await walk("engine");
  for (const relative of [
    "portable/dock.py",
    "assets/favicon-32x32.png",
    "editor/talon-editor.vsix",
    "extension/manifest.json",
    "extension/popup.html",
    "extension/popup.css",
    "extension/popup.js",
    "extension/read.js",
    "extension/lifecycle.js",
    "extension/target.js",
    "extension/jira.js",
  ]) {
    try {
      await lstat(join(root, relative));
      files.push(relative);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  for (const name of [
    "engine/worker.cjs",
    "engine/download.cjs",
    "engine/node.exe",
  ])
    if (!files.includes(name)) throw Error("Eksik motor");
  return files.sort();
}
async function digest(path) {
  const h = createHash("sha256");
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest("hex");
}
function seal(manifest, privateKey) {
  if (privateKey.asymmetricKeyType !== "ed25519")
    throw Error("Ed25519 gerekli");
  return {
    manifest,
    signature: sign(null, Buffer.from(manifest), privateKey).toString("base64"),
  };
}
function unseal(packet, key) {
  const { manifest, signature } = signed.parse(packet);
  if (
    key.asymmetricKeyType !== "ed25519" ||
    !verify(null, Buffer.from(manifest), key, Buffer.from(signature, "base64"))
  )
    throw Error("Geçersiz imza");
  return JSON.parse(manifest);
}
async function relativeFile(dir, name) {
  const file = resolve(dir, name);
  if ((await realpath(file)) !== file || !(await lstat(file)).isFile())
    throw Error("Dosya yolu geçersiz");
  return file;
}
export async function stamp(dir, version, stage, key) {
  const files = {};
  for (const name of await inventory(dir))
    files[name] = await digest(await relativeFile(dir, name));
  return seal(
    JSON.stringify(bundle.parse({ channel: stage, version, files })),
    key,
  );
}
export async function validate(dir, key, stage) {
  const file = await relativeFile(dir, "talon.release.json");
  const release = bundle.parse(
    unseal(JSON.parse(await readFile(file, "utf8")), key),
  );
  if (release.channel !== stage) throw Error("Kanal uyuşmuyor");
  const list = await inventory(dir);
  if (list.length !== Object.keys(release.files).length)
    throw Error("Eksik bileşen");
  for (const name of list)
    if ((await digest(await relativeFile(dir, name))) !== release.files[name])
      throw Error("Sürüm dosyası değişmiş");
  return release;
}
export async function publish(
  archive,
  url,
  stage,
  privateKey,
  out,
  approval = "",
) {
  const name = basename(archive),
    address = new URL(url);
  if (
    !/^[a-zA-Z0-9_-]{1,80}\.zip$/.test(name) ||
    address.protocol !== "https:" ||
    address.username ||
    address.password ||
    address.port ||
    address.search ||
    address.hash
  )
    throw Error("Adres veya paket adı geçersiz");
  const info = {
    name,
    url,
    sha256: await digest(archive),
    size: (await lstat(archive)).size,
    channel: channel.parse(stage),
  };
  await mkdir(out, { recursive: true });
  if (stage === "stable") {
    if (approval !== info.sha256)
      throw Error(
        "Kararlı kanala geçiş için sınanan önizleme paketinin SHA-256 değeriyle onay verin.",
      );
    const preview = unseal(
      JSON.parse(
        await readFile(join(out, info.sha256 + "-preview.json"), "utf8"),
      ),
      createPublicKey(privateKey),
    );
    if (
      preview.channel !== "preview" ||
      preview.sha256 !== info.sha256 ||
      preview.size !== info.size ||
      preview.name !== info.name
    )
      throw Error("Önizleme gerekli");
  }
  const packet = JSON.stringify(seal(JSON.stringify(info), privateKey));
  const record = join(out, info.sha256 + "-" + stage + ".json");
  try {
    await writeFile(record, packet, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST" || (await readFile(record, "utf8")) !== packet)
      throw e;
  }
  const staging = join(
    out,
    stage + "-" + randomBytes(16).toString("hex") + ".tmp",
  );
  await writeFile(staging, packet, { flag: "wx" });
  try {
    await rename(staging, join(out, stage + ".json"));
  } finally {
    await unlink(staging).catch(() => {});
  }
  return info.sha256;
}
export async function launch(candidate, previous, key, stage, start) {
  try {
    await validate(candidate, key, stage);
    if (await start(candidate)) return "current";
  } catch (e) {
    if (e?.code === "TALON_UNKNOWN") throw e;
  }
  await validate(previous, key, "stable");
  if (!(await start(previous))) throw Error("Önceki sürüm açılamadı");
  return "previous";
}
export function start(dir, testChild) {
  return new Promise((done, reject) => {
    const ticket = randomBytes(16).toString("hex"),
      marker = join(tmpdir(), "talon-ready-" + ticket);
    const child = spawn(
      join(dir, "Talon.exe"),
      ["--verify-start", ticket, ...(testChild ? ["--test-memory"] : [])],
      {
        cwd: dir,
        ...(testChild
          ? {
              env: {
                ...process.env,
                WEBVIEW2_USER_DATA_FOLDER: join(dir, "test-browser"),
              },
            }
          : {}),
        detached: !testChild,
        windowsHide: false,
        stdio: "ignore",
      },
    );
    if (testChild) testChild(child);
    let finished = false;
    const finish = (ok) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(check);
      void unlink(marker).catch(() => {});
      child.unref();
      done(ok);
    };
    const timer = setTimeout(() => {
      if (!child.kill()) {
        clearInterval(check);
        reject(
          Object.assign(Error("Başlangıç durumu bilinmiyor"), {
            code: "TALON_UNKNOWN",
          }),
        );
      }
    }, 25000);
    const check = setInterval(async () => {
      try {
        if ((await readFile(marker, "utf8")) === String(child.pid))
          finish(true);
      } catch {}
    }, 250);
    child.once("error", () => finish(false));
    child.once("exit", (code) => finish(code === 0));
  });
}
if (
  process.argv[1] &&
  basename(process.argv[1]) === "release.mjs" &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [action, keyFile, dir, stage, arg, out, approval] =
    process.argv.slice(2);
  const key = await readFile(keyFile);
  if (action === "check") {
    const packet = JSON.parse(
      await readFile(join(dir, channel.parse(stage) + ".json"), "utf8"),
    );
    const info = unseal(packet, createPublicKey(key));
    if (info.channel !== stage) throw Error("Kanal uyuşmuyor");
    console.log(JSON.stringify(info));
  } else if (action === "stamp")
    await writeFile(
      join(dir, "talon.release.json"),
      JSON.stringify(await stamp(dir, arg, stage, createPrivateKey(key))),
      { flag: "wx" },
    );
  else if (action === "publish")
    console.log(
      await publish(dir, arg, stage, createPrivateKey(key), out, approval),
    );
  else if (action === "launch")
    console.log(
      await launch(
        resolve(dir),
        resolve(arg),
        createPublicKey(key),
        channel.parse(stage),
        start,
      ),
    );
  else throw Error("Geçersiz işlem");
}
