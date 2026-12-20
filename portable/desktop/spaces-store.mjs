import { readFileSync, mkdirSync, lstatSync } from "node:fs";
import { writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spaces, spaceRequest } from "./spaces";
import { readStudio, writeStudio } from "./studio-store.mjs";
function directory(root, key) {
  const space = spaces.parse(key);
  const home = space === "personal" ? root : join(root, "talon-space-" + space);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const info = lstatSync(home);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error("space");
  return home;
}
export function openSpace(baseHome) {
  let space = "personal";
  try {
    space = spaces.parse(readFileSync(join(baseHome, "active-space"), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw Error("space");
  }
  return { space, home: directory(baseHome, space) };
}
export async function switchSpace(
  request,
  { baseHome, space, studio, choose, confirm, locked, disconnect, app },
) {
  const { target } = spaceRequest.parse(request);
  if (target === space) return;
  if (locked()) throw Error("cancelled");
  const names = {
    personal: choose("Kişisel", "Personal"),
    work: choose("İş", "Work"),
    study: choose("Eğitim", "Study"),
  };
  await confirm(
    names[space] +
      " → " +
      names[target] +
      "\n" +
      choose(
        "Talon yeniden başlayacak. Kaydedilmeyen taslaklar ve oturum anahtarları temizlenecek.",
        "Talon will restart. Unsaved drafts and session keys will be cleared.",
      ),
  );
  if (locked()) throw Error("cancelled");
  const home = directory(baseHome, target);
  if (studio.offline) {
    const next = await readStudio(home);
    if (!next.offline) await writeStudio(home, { ...next, offline: true });
  }
  const dest = join(baseHome, "active-space"),
    temp = dest + "." + randomUUID();
  try {
    await writeFile(temp, target, { mode: 0o600, flag: "wx" });
    if (locked()) throw Error("cancelled");
    await rename(temp, dest);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
  disconnect();
  app.relaunch({ args: [] });
  app.exit(0);
}
