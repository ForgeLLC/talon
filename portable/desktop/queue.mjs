import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { parseSteps } from "./shared";
const entries = z
  .array(
    z.strictObject({
      id: z.uuid(),
      text: z.string().min(1).max(600),
      at: z.number().int().min(0).max(12),
      uncertain: z.boolean(),
      updated: z.number().optional(),
      completed: z.array(z.string().max(64)).max(12).optional(),
    }),
  )
  .max(20);
export async function queue(home, req, run, signal, vault) {
  const legacy = join(home, "tasks.json"),
    file = vault ? join(home, "tasks.enc") : legacy;
  let migrate = false;
  if (
    vault &&
    (!vault.isEncryptionAvailable() ||
      (process.platform === "linux" &&
        !["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(
          vault.getSelectedStorageBackend(),
        )))
  )
    throw Error("vault");
  let items = [];
  try {
    const bytes = await readFile(file);
    items = entries.parse(
      JSON.parse(vault ? vault.decryptString(bytes) : bytes.toString("utf8")),
    );
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    if (vault) {
      try {
        items = entries.parse(JSON.parse(await readFile(legacy, "utf8")));
        migrate = true;
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
    }
  }
  const persist = async () => {
    const tmp = file + "." + randomUUID();
    const raw = JSON.stringify(entries.parse(items));
    const data = vault ? vault.encryptString(raw) : raw;
    if (vault && vault.decryptString(data) !== raw) throw Error("vault");
    try {
      await writeFile(tmp, data, {
        mode: 0o600,
        flag: "wx",
      });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true }).catch(() => {});
    }
  };
  if (migrate) {
    await persist();
    await rm(legacy, { force: true });
  }
  let message = "";
  if (req.action === "add") {
    parseSteps(req.text);
    if (items.length >= 20) throw Error("full");
    items.push({ id: randomUUID(), text: req.text, at: 0, uncertain: false });
    await persist();
  } else if (req.action !== "list") {
    const index = items.findIndex((item) => item.id === req.id);
    if (index < 0) throw Error("invalid");
    const item = items[index];
    if (req.action === "remove") items.splice(index, 1);
    else if (req.action === "verify") {
      if (!item.uncertain) throw Error("stale");
      item.uncertain = false;
      item.at++;
      item.updated = Date.now();
      item.completed = parseSteps(item.text)
        .slice(0, item.at)
        .map((s) => s.action);
      if (item.at >= parseSteps(item.text).length) items.splice(index, 1);
    } else if (req.action === "run") {
      const steps = parseSteps(item.text);
      if (item.uncertain || item.at >= steps.length) throw Error("uncertain");
      signal.throwIfAborted();
      message = await run(item.text, item.at, async (at, uncertain) => {
        if (at !== item.at + (uncertain ? 0 : 1) || at > steps.length)
          throw Error("stale");
        item.updated = Date.now();
        item.completed = steps.slice(0, at).map((s) => s.action);
        item.at = at;
        item.uncertain = uncertain;
        await persist();
      });
      if (item.at === steps.length) items.splice(index, 1);
    }
    await persist();
  }
  return JSON.stringify({
    items: items.map((item) => ({
      ...item,
      next: parseSteps(item.text)[item.at]?.action,
    })),
    message,
  });
}
