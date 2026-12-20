import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  platform,
  release,
  arch,
  freemem,
  totalmem,
  availableParallelism,
  tmpdir,
} from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import {
  access,
  mkdtemp,
  readFile,
  unlink,
  rmdir,
  stat,
} from "node:fs/promises";
import { constants } from "node:fs";
const execute = promisify(execFile);
const win = platform() === "win32",
  mac = platform() === "darwin";
const root = process.env.SystemRoot || "C:\\Windows";
const system = join(root, "System32");
const shell = join(system, "WindowsPowerShell", "v1.0", "powershell.exe");
const linux = (name) => ["/usr/bin", "/bin"].map((dir) => join(dir, name));
function candidates(app) {
  if (win) return [join(system, app === "editor" ? "notepad.exe" : "calc.exe")];
  if (mac) return ["/usr/bin/open"];
  return (
    app === "editor"
      ? ["gnome-text-editor", "gedit", "kate", "mousepad"]
      : ["gnome-calculator", "kcalc", "galculator"]
  ).flatMap(linux);
}
async function locate(paths) {
  for (const path of paths) {
    if (!isAbsolute(path)) continue;
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {}
  }
  return null;
}
async function captureTools() {
  if (win) return await locate([shell]);
  if (mac)
    return (
      (await locate(["/usr/bin/osascript"])) &&
      (await locate(["/usr/sbin/screencapture"]))
    );
  return (
    (await locate(linux("zenity"))) &&
    (await locate([...linux("gnome-screenshot"), ...linux("grim")]))
  );
}
export async function observe(scopes) {
  const apps = [];
  for (const name of ["calculator", "editor"])
    if (await locate(candidates(name))) apps.push(name);
  return {
    platform: platform(),
    release: release(),
    arch: arch(),
    processors: availableParallelism(),
    freeMiB: Math.floor(freemem() / 1048576),
    totalMiB: Math.floor(totalmem() / 1048576),
    apps,
    approved: [...scopes],
    captureAvailable: Boolean(await captureTools()),
  };
}
export async function launch(app, signal) {
  const path = await locate(candidates(app));
  if (!path) throw Error("Uygulama bulunamadı.");
  signal.throwIfAborted();
  return new Promise((accept, reject) => {
    const child = spawn(
      path,
      mac
        ? [
            "-b",
            app === "editor" ? "com.apple.TextEdit" : "com.apple.calculator",
          ]
        : [],
      {
        stdio: "ignore",
        detached: true,
        shell: false,
        cwd: win ? system : "/",
      },
    );
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      accept({ app, started: true });
    });
  });
}
const windowsCapture = String.raw`$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$answer=[Windows.Forms.MessageBox]::Show("Ana ekrandaki tüm görünür içerik bağlı istemciye tek kare olarak verilsin mi?","Talon",4,48,256)
if($answer -ne "Yes"){exit 1}
Start-Sleep -Milliseconds 250
$r=[Windows.Forms.Screen]::PrimaryScreen.Bounds
if($r.Width*$r.Height -gt 17000000){exit 1}
$b=[Drawing.Bitmap]::new($r.Width,$r.Height)
$g=[Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen($r.Location,[Drawing.Point]::Empty,$r.Size)
$g.Dispose()
$ratio=[Math]::Min(1,1600/[Math]::Max($r.Width,$r.Height))
$t=[Drawing.Bitmap]::new($b,[int]($r.Width*$ratio),[int]($r.Height*$ratio))
$b.Dispose()
$stream=[IO.MemoryStream]::new()
$t.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
$t.Dispose()
[Console]::OpenStandardOutput().Write($stream.ToArray(),0,$stream.Length)
$stream.Dispose()`;
export async function screenshot(signal) {
  const tool = await captureTools();
  if (!tool) throw Error("Ekran aracı bulunamadı.");
  const options = {
    encoding: "buffer",
    maxBuffer: 4_000_000,
    timeout: 30000,
    windowsHide: true,
    signal,
    cwd: win ? system : "/",
  };
  if (win) {
    const { stdout } = await execute(
      tool,
      ["-NoProfile", "-NonInteractive", "-Command", windowsCapture],
      options,
    );
    if (stdout[0] !== 255 || stdout[1] !== 216) throw Error();
    return {
      type: "image",
      data: stdout.toString("base64"),
      mimeType: "image/jpeg",
    };
  }
  const message =
    "Talon · Görünür ekran içeriği bağlı istemciye tek kare olarak verilsin mi?";
  if (mac)
    await execute(
      "/usr/bin/osascript",
      [
        "-e",
        'display dialog "' +
          message +
          '" buttons {"İptal","Paylaş"} default button 1 cancel button 1',
      ],
      options,
    );
  else
    await execute(
      await locate(linux("zenity")),
      ["--question", "--default-cancel", "--text=" + message],
      options,
    );
  const dir = await mkdtemp(join(resolve(tmpdir()), "talon-frame-"));
  const file = join(dir, "frame.png");
  try {
    await execute(
      tool,
      mac
        ? ["-x", "-m", "-t", "png", file]
        : tool.endsWith("grim")
          ? [file]
          : ["-f", file],
      options,
    );
    if ((await stat(file)).size > 4000000) throw Error();
    const bytes = await readFile(file, { signal });
    if (bytes.readUInt32BE(0) !== 0x89504e47) throw Error();
    return {
      type: "image",
      data: bytes.toString("base64"),
      mimeType: "image/png",
    };
  } finally {
    await unlink(file).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
