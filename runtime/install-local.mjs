import { generateKeyPairSync, createHash } from "node:crypto";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import {
  readFile,
  copyFile,
  link,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  writeFile,
  rename,
  stat,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join, resolve, relative } from "node:path";
import { stamp, validate } from "./release.mjs";

const separate = process.argv[2] === "--separate";
const version = JSON.parse(
  await readFile("src-tauri/tauri.conf.json", "utf8"),
).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Sürüm geçersiz.");
const destination = resolve("Talon-Windows-" + version);
if (separate && (await stat(destination).catch(() => null)))
  throw Error("Ayrı paket zaten var.");
const priorVersion = separate ? process.argv[3] : undefined;
if (priorVersion && !/^\d+\.\d+\.\d+$/.test(priorVersion))
  throw Error("Önceki sürüm numarası geçersiz.");
const current = resolve(
  priorVersion ? "Talon-Windows-" + priorVersion : "Talon-Windows",
);
const stage = await mkdtemp(resolve("src-tauri/target/verified-"));
const starter = join(stage, "startup");
const previous = join(starter, "previous");
const exe = "Talon Başlat.exe";
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const packet = "talon.release.json";

async function sign(dir, version, channel) {
  const manifest = await stamp(dir, version, channel, privateKey);
  await writeFile(join(dir, packet), JSON.stringify(manifest), { flag: "wx" });
  await validate(dir, publicKey, channel);
  return manifest;
}

await mkdir(previous, { recursive: true });
if (!separate)
  for (const item of await readdir(current)) {
    if (
      [
        "portable",
        "engine",
        "Talon.exe",
        "startup",
        exe,
        "Talon Başlat.pdb",
        packet,
      ].includes(item)
    )
      continue;
    await cp(join(current, item), join(stage, item), { recursive: true });
  }
await copyFile(join(current, "Talon.exe"), join(previous, "Talon.exe"));
await cp(join(current, "engine"), join(previous, "engine"), {
  recursive: true,
});

const previousVersion = JSON.parse(
  JSON.parse(await readFile(join(current, packet), "utf8")).manifest,
).version;
await sign(previous, previousVersion, "stable");
await copyFile(
  resolve("src-tauri/target/debug/talon.exe"),
  join(stage, "Talon.exe"),
);
async function fingerprint(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
const engine = resolve("src-tauri/target/debug/engine");
await cp(engine, join(stage, "engine"), {
  recursive: true,
  filter: async (path, dest) => {
    const name = relative(engine, path);
    if (name === join("gpu", "small.bin")) return false;
    if (!separate) return true;
    if (!/^(gpu|voice)[\\/][a-zA-Z0-9_.-]+$/.test(name)) return true;
    const saved = join(previous, "engine", name);
    const prior = await stat(saved).catch(() => null);
    if (
      !prior?.isFile() ||
      prior.size < 1024 * 1024 ||
      (await stat(path)).size !== prior.size
    )
      return true;
    if ((await fingerprint(saved)) !== (await fingerprint(path))) return true;
    try {
      await link(saved, dest);
      return false;
    } catch {
      return true;
    }
  },
});
await mkdir(join(stage, "portable"), { recursive: true });
await copyFile("portable/dock.py", join(stage, "portable", "dock.py"));
await mkdir(join(stage, "assets"), { recursive: true });
await copyFile(
  "assets/favicon-32x32.png",
  join(stage, "assets", "favicon-32x32.png"),
);
if (separate) {
  await cp("extension", join(stage, "extension"), { recursive: true });
  await mkdir(join(stage, "editor"));
  await copyFile(
    "editor/talon-editor.vsix",
    join(stage, "editor/talon-editor.vsix"),
  );
}
const preview = await sign(stage, version, "preview");
const hash = createHash("sha256").update(preview.manifest).digest("hex");
console.log("Yerel önizleme", hash);
execFileSync(process.execPath, ["test/desktop.mjs"], {
  env: { ...process.env, TALON_TEST_BINARY: join(stage, "Talon.exe") },
  stdio: "inherit",
});
await validate(stage, publicKey, "preview");
await rename(join(stage, packet), join(starter, "preview.json"));
const stable = await sign(stage, version, "stable");
if (
  JSON.stringify(JSON.parse(stable.manifest).files) !==
  JSON.stringify(JSON.parse(preview.manifest).files)
)
  throw Error("Önizleme değişti");
await copyFile(process.execPath, join(starter, "node.exe"));
await build({
  entryPoints: ["runtime/boot.mjs"],
  outfile: join(starter, "boot.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  define: {
    TALON_LOCAL_PUBLIC_KEY: JSON.stringify(
      publicKey.export({ type: "spki", format: "pem" }),
    ),
  },
});
execFileSync(
  "rustc",
  ["--edition=2021", "-O", "runtime/launcher.rs", "-o", join(stage, exe)],
  { stdio: "inherit" },
);
function check(dir) {
  execFileSync(
    join(dir, "startup", "node.exe"),
    [join(dir, "startup", "boot.mjs"), "--check"],
    { stdio: "inherit" },
  );
}
check(stage);
if (separate) {
  await rename(stage, destination);
  check(destination);
  console.log("Doğrulanmış bağımsız paket", destination);
} else {
  const backup = stage + "-previous";
  await rename(current, backup);
  try {
    await rename(stage, current);
    check(current);
  } catch (error) {
    if (await stat(current).catch(() => null)) await rename(current, stage);
    await rename(backup, current);
    throw error;
  }
  console.log("Doğrulanmış yerel kurulum", current, "Yedek", backup);
}
