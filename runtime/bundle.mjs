import { build } from "esbuild";
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
const folder = "src-tauri/engine/";
mkdirSync(folder, { recursive: true });
copyFileSync(process.execPath, folder + "node.exe");
cpSync(
  "node_modules/playwright-core",
  folder + "node_modules/playwright-core",
  { recursive: true },
);
await build({
  entryPoints: ["runtime/worker.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  external: ["playwright-core"],
  outfile: folder + "worker.cjs",
});
await build({
  entryPoints: ["runtime/download.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  outfile: folder + "download.cjs",
});

await build({
  entryPoints: ["runtime/bridge/cli.mjs"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: folder + "bridge.cjs",
});
