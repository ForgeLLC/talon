import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { events } from "./assist";
import { atomic } from "./references.mjs";
const read = async (file) => {
  try {
    return events.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return [];
  }
};
const fileAt = (home) => join(home, "outcomes.json");
export async function audit(home, req, confirm, choose) {
  const file = fileAt(home),
    rows = await read(file);
  if (req.action === "verify") {
    const item = rows.find(
      (r) => r.id === req.id && ["uncertain", "pending"].includes(r.status),
    );
    if (!item) throw Error("stale");
    await confirm(
      choose(
        "Bu işlemin sonucunu kontrol ettin mi? Yeniden çalıştırılmayacak.",
        "Did you check this action? It will not run again.",
      ) +
        "\n" +
        item.action,
    );
    item.status = "verified";
    await atomic(file, JSON.stringify(rows));
  }
  if (req.action === "clearHistory") {
    const kept = rows.filter((r) =>
      ["uncertain", "pending"].includes(r.status),
    );
    await atomic(file, JSON.stringify(kept));
    return JSON.stringify(kept);
  }
  return JSON.stringify(rows);
}
export function effect(req) {
  if (["desktop", "run_tool", "mail", "export"].includes(req.type)) return true;
  if (req.type === "system")
    return ![
      "apps",
      "windows",
      "printers",
      "audio",
      "aliases",
      "disks",
      "startup",
      "resources",
      "devices",
      "readiness",
      "capabilities",
    ].includes(req.action);
  if (req.type === "browser")
    return [
      "press",
      "fill",
      "apply",
      "follow",
      "open",
      "close",
      "pages",
    ].includes(req.action);
  if (req.type === "office") return true;
  if (req.type === "assist") return req.action === "copyNear";
  if (req.type === "organize") return req.action === "move";
  return (
    req.type === "access" && ["write", "press", "focus"].includes(req.action)
  );
}
export async function record(home, name, history, dispatch) {
  const file = fileAt(home),
    rows = await read(file);
  const uncertain = rows.filter((r) =>
    ["pending", "uncertain"].includes(r.status),
  );
  if (uncertain.length >= 150) throw Error("full");
  const entry = {
    id: randomUUID(),
    at: Date.now(),
    action: name,
    status: "pending",
  };
  const save = async () => {
    const current = [
      entry,
      ...uncertain,
      ...rows.filter((r) => !uncertain.includes(r)),
    ].slice(0, 150);
    await atomic(
      file,
      JSON.stringify(
        events.parse(
          !history && entry.status === "done" ? current.slice(1) : current,
        ),
      ),
    );
  };
  await save();
  try {
    const value = await dispatch();
    entry.status = "done";
    entry.end = Date.now();
    await save();
    return value;
  } catch (e) {
    entry.status = "uncertain";
    entry.end = Date.now();
    await save();
    throw e;
  }
}
