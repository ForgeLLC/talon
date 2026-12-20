import { packager } from "@electron/packager";
import { build } from "esbuild";
import {
  copyFileSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const src = "portable/desktop/",
  dir = mkdtempSync(join(tmpdir(), "talon-stage-"));
const options = { bundle: true, minify: true, legalComments: "eof" };
await build({
  ...options,
  platform: "node",
  target: "node22",
  entryPoints: [src + "main.mjs"],
  format: "cjs",
  external: ["electron"],
  outfile: join(dir, "main.cjs"),
});
await build({
  ...options,
  plugins: [
    {
      name: "portable-commands",
      setup(builder) {
        builder.onResolve({ filter: /^\.\/copyLink$/ }, () => ({
          path: resolve("portable/desktop/invoke.ts"),
        }));
        builder.onResolve({ filter: /^@tauri-apps\/api\/core$/ }, () => ({
          path: resolve("portable/desktop/invoke.ts"),
        }));
      },
    },
  ],
  platform: "browser",
  entryPoints: [src + "ui.tsx"],
  jsx: "automatic",
  outfile: join(dir, "ui.js"),
});
for (const f of ["index.html", "preload.cjs"])
  copyFileSync(src + f, join(dir, f));
copyFileSync("public/listen.js", join(dir, "listen.js"));
copyFileSync("assets/mark-white.svg", join(dir, "mark.svg"));
writeFileSync(
  join(dir, "package.json"),
  JSON.stringify({
    name: "talon",
    productName: "Talon",
    version,
    main: "main.cjs",
  }),
);
if (process.argv.includes("--test")) {
  mkdirSync("dist/portable", { recursive: true });
  for (const f of [
    "index.html",
    "listen.js",
    "mark.svg",
    "ui.js",
    "ui.css",
    "main.cjs",
  ])
    copyFileSync(join(dir, f), join("dist/portable", f));
} else {
  const mac = process.platform === "darwin";
  if (!mac && process.platform !== "linux")
    throw Error("Build on the target system.");
  const tools = resolve("dist/native");
  const resources = [
    resolve("extension"),
    resolve("runtime/office.py"),
    resolve("portable/desktop/organize.py"),
    resolve("portable/desktop/office_cli.py"),
    resolve("portable/desktop/requirements.txt"),
    join(tools, "talon-action"),
    join(tools, "whisper-cli"),
    join(tools, "talon-voice"),
    resolve("runtime/LICENSE-Whisper"),
    resolve("runtime/LICENSE-whisper.cpp"),
  ];
  if (mac)
    resources.push(
      join(tools, "talon-ocr"),
      join(tools, "talon-access"),
      join(tools, "talon-system"),
    );
  else
    resources.push(
      resolve("portable/desktop/access.py"),
      resolve("portable/desktop/system.py"),
    );
  const [out] = await packager({
    dir,
    name: "Talon",
    appBundleId: "app.talon.desktop",
    electronVersion: "45.8.2",
    out: resolve("dist/packages"),
    asar: true,
    prune: false,
    overwrite: true,
    extraResource: resources,
    extendInfo: {
      NSCameraUsageDescription: "Check the camera locally when requested.",
      NSMicrophoneUsageDescription: "Transcribe a voice command on this Mac.",
      NSScreenCaptureUsageDescription: "Read text from one screen on this Mac.",
    },
  });
  if (mac)
    execFileSync("/usr/bin/codesign", [
      "--force",
      "--deep",
      "--sign",
      "-",
      join(out, "Talon.app"),
    ]);
  writeFileSync("dist/package-path", out);
}
