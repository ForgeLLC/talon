import { readFile, writeFile, rename } from "node:fs/promises";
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
    }),
  )
  .max(20);
export async function queue(home, req, run, signal) {
  const file = join(home, "tasks.json");
  let items = [];
  try {
    items = entries.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const persist = async () => {
    const tmp = file + "." + randomUUID();
    await writeFile(tmp, JSON.stringify(entries.parse(items)), {
      mode: 0o600,
      flag: "wx",
    });
    await rename(tmp, file);
  };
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
      if (item.at >= parseSteps(item.text).length) items.splice(index, 1);
    } else if (req.action === "run") {
      const steps = parseSteps(item.text);
      if (item.uncertain || item.at >= steps.length) throw Error("uncertain");
      signal.throwIfAborted();
      message = await run(item.text, item.at, async (at, uncertain) => {
        item.at = at;
        item.uncertain = uncertain;
        await persist();
      });
      if (item.at === steps.length) items.splice(index, 1);
    }
    await persist();
  }
  return JSON.stringify({ items, message });
}
