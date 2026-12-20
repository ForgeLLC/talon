import { spawn } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { toolRequest } from "./flow.ts";
const programs = {
  paint: ["com.apple.Preview", "drawing", "pinta", "kolourpaint", "krita"],
  explorer: ["com.apple.finder", "nautilus", "dolphin", "thunar", "nemo"],
  chrome: [
    "com.google.Chrome",
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
  ],
  edge: ["com.microsoft.edgemac", "microsoft-edge-stable", "microsoft-edge"],
};
export async function resolveTool(req, platform, exists) {
  const { tool } = toolRequest.parse(req);
  const [bundle, ...names] = programs[tool];
  if (platform === "darwin") return ["/usr/bin/open", "-b", bundle];
  if (platform === "linux")
    for (const name of names) {
      const path = "/usr/bin/" + name;
      if (await exists(path)) return [path];
    }
  throw Error("unsupported");
}
export async function launchTool(
  req,
  { signal, choose, confirm, fail, offline },
) {
  const guard = () => {
    signal.throwIfAborted();
    if (offline() && ["chrome", "edge"].includes(req.tool)) fail("offline");
  };
  guard();
  const [command, ...args] = await resolveTool(req, process.platform, (p) =>
    access(p, constants.X_OK).then(
      () => true,
      () => false,
    ),
  );
  await confirm(
    choose("Uygulamayı aç? ", "Open application? ") +
      [command, ...args].join(" "),
  );
  guard();
  await new Promise((resolve, reject) => {
    const proc = spawn(command, args, { stdio: "ignore", detached: true });
    proc.once("error", () => reject(Error("unsupported")));
    proc.once("spawn", () => {
      proc.unref();
      resolve();
    });
  });
  return choose("Başlatma isteği iletildi.", "Launch requested.");
}
