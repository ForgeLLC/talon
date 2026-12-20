import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { files } from "./organizer";
import { existsSync } from "node:fs";
let pending;
export function resetPlan() {
  pending = undefined;
}
export async function organize(
  req,
  { dialog, win, choose, confirm, signal, fail, native },
) {
  const python = [
    "/opt/homebrew/bin/python3",
    "/usr/local/bin/python3",
    "/usr/bin/python3",
  ].find(existsSync);
  if (!python) fail("native");
  const invoke = async (data) => {
    signal.throwIfAborted();
    return JSON.parse(
      await native(
        python,
        ["-I", join(process.resourcesPath, "organize.py")],
        JSON.stringify(data),
        signal,
      ),
    );
  };
  const previous = pending;
  resetPlan();
  if (req.action === "pick") {
    const result = await dialog.showOpenDialog(win, {
      properties: ["openDirectory"],
    });
    if (result.canceled) fail("cancelled");
    const folder = result.filePaths[0],
      tr = choose(true, false);
    if (/[\p{Cc}\p{Cf}]/u.test(folder)) fail("invalid");
    const { root, items, skipped } = await invoke({ folder, tr });
    const rows = new Map();
    const view = files.parse({
      folder,
      skipped,
      items: items.map((row) => {
        const id = randomUUID();
        rows.set(id, row);
        return {
          source: row.source,
          target: row.target,
          blocked: row.blocked,
          id,
        };
      }),
    });
    signal.throwIfAborted();
    pending = { folder, tr, root, rows, expires: Date.now() + 300000 };
    return JSON.stringify(view);
  }
  const row = previous?.rows.get(req.id);
  if (!row || row.blocked || previous.expires < Date.now()) fail("stale");
  const { folder, tr, root } = previous;
  await confirm(
    [
      choose("Bu dosya taşınsın mı?", "Move this file?"),
      folder,
      row.source,
      "→ " + row.target,
    ].join("\n"),
  );
  if (!(await invoke({ folder, tr, root, row })).moved) fail("native");
  return row.target;
}
