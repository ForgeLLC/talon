import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { studioSchema } from "./studio";
export async function readStudio(home) {
  try {
    return studioSchema.parse(
      JSON.parse(await readFile(join(home, "studio.json"), "utf8")),
    );
  } catch (e) {
    return studioSchema.parse(
      e.code === "ENOENT" ? {} : { offline: true, history: false },
    );
  }
}
export async function writeStudio(home, value) {
  const checked = studioSchema.parse(value);
  const dest = join(home, "studio.json");
  const temp = dest + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(checked), { flag: "wx", mode: 0o600 });
    await rename(temp, dest);
    return checked;
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}
