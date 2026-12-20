import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { advance, flowRequest, routines } from "./flow";
const active = new Set();
export async function flow(home, raw, run, signal) {
  const req = flowRequest.parse(raw);
  const file = join(home, "flows.json");
  if (active.has(file)) throw Error("busy");
  active.add(file);
  try {
    let items = [],
      message = "";
    try {
      items = routines.parse(JSON.parse(await readFile(file, "utf8")));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const save = async () => {
      const tmp = file + "." + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(routines.parse(items)), {
          mode: 0o600,
          flag: "wx",
        });
        await rename(tmp, file);
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }
    };
    signal.throwIfAborted();
    if (req.action === "save") {
      if (items.length >= 20) throw Error("full");
      items.unshift({
        id: randomUUID(),
        definition: req.definition,
        index: 0,
        pending: false,
        answer: null,
      });
      await save();
    } else if (req.action !== "list") {
      const item = items.find((r) => r.id === req.id);
      if (!item || item.index !== req.index) throw Error("stale");
      if (req.action === "remove") {
        items = items.filter((r) => r !== item);
        await save();
      } else {
        const current = item.definition.steps[item.index];
        if (!current) throw Error("stale");
        if (item.pending) {
          if (req.action !== "verify") throw Error("uncertain");
          advance(item);
          await save();
        } else if (current.action === "question") {
          if (req.action !== "answer") throw Error("question");
          item.answer = req.answer;
          advance(item);
          await save();
        } else {
          if (req.action !== "step") throw Error("invalid");
          message = await run(current.action, async (at, pending) => {
            if (item.index !== req.index) throw Error("stale");
            if (pending && at === 0) {
              item.pending = true;
              await save();
            } else if (!pending && at === 1) {
              advance(item);
              await save();
            } else throw Error("invalid");
          });
        }
      }
    }
    return JSON.stringify({ items, message });
  } finally {
    active.delete(file);
  }
}
