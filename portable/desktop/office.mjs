import { spawn } from "node:child_process";
import { join } from "node:path";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
function execute(exe, args, root, model, signal, payload = "") {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, ["-I", "-X", "utf8", ...args], {
      cwd: root,
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        PATH: "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin",
        HOME: process.env.HOME,
        TALON_MODEL: model,
        LANG: "en_US.UTF-8",
      },
    });
    let bytes = 0,
      parts = [];
    const terminate = () => {
      if (proc.pid && proc.exitCode === null)
        try {
          process.kill(-proc.pid, "SIGKILL");
        } catch {}
    };
    signal.addEventListener("abort", terminate, { once: true });
    proc.stdout.on("data", (data) => {
      bytes += data.length;
      if (bytes > 2000000) terminate();
      else parts.push(data);
    });
    proc.once("error", reject);
    proc.once("close", (code) => {
      signal.removeEventListener("abort", terminate);
      if (code === 0 && !signal.aborted)
        resolve(Buffer.concat(parts).toString("utf8"));
      else reject(Error("office"));
    });
    proc.stdin.on("error", () => {});
    proc.stdin.end(payload);
  });
}
export async function office(
  req,
  { confirm, choose, home, signal, model, fail },
) {
  const root = join(home, "TalonOffice");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const tools = process.resourcesPath;
  const requirements = join(tools, "requirements.txt");
  const version = createHash("sha256")
    .update(await readFile(requirements))
    .digest("hex")
    .slice(0, 16);
  const env = join(home, "office-" + version);
  const python = join(env, "bin/python3"),
    ready = join(env, ".installed");
  if (req.type === "officeSetup") {
    await confirm(
      choose(
        "Belge araçları için PyPI paketlerini ayrı bir Python ortamına kur? Python 3.11+ ve venv gerekli.",
        "Install document dependencies from PyPI into a dedicated environment? Requires Python 3.11+ with venv.",
      ),
    );
    const candidates = [
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "/usr/bin/python3",
    ];
    for (const exe of candidates) {
      try {
        await execute(
          exe,
          ["-c", "import sys; assert sys.version_info >= (3,11)"],
          root,
          model,
          signal,
        );
        await execute(exe, ["-m", "venv", env], root, model, signal);
        await execute(
          python,
          [
            "-m",
            "pip",
            "--isolated",
            "install",
            "--quiet",
            "--disable-pip-version-check",
            "--only-binary=:all:",
            "-r",
            requirements,
          ],
          root,
          model,
          signal,
        );
        await writeFile(ready, version, { mode: 0o600 });
        return choose("Belge araçları hazır.", "Document tools installed.");
      } catch {
        signal.throwIfAborted();
      }
    }
    fail("setup");
  }
  const q = req.request;
  if (
    q.parallel &&
    ![61, 65, 66, 67, 73, 78, 80, 81, 83, 84, 112, 114, 117, 120].includes(q.op)
  )
    fail("invalid");
  if (q.op === 74 && q.arg && q.arg.toLowerCase() !== "libreoffice")
    fail("invalid");
  await access(ready).catch(() => fail("setup"));
  if (q.op === 118) await access(model).catch(() => fail("model"));
  await confirm(
    choose("Cihazda belge işlemini başlat?", "Run local document task?") +
      " #" +
      q.op +
      "\n" +
      [q.path, q.other, q.parallel, q.arg].filter(Boolean).join("\n"),
  );
  return execute(
    python,
    [join(tools, "office_cli.py")],
    root,
    model,
    signal,
    JSON.stringify(q),
  );
}
