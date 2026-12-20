import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { entries, receipt, receiptRequest } from "./receipts";

const missed = new Set();
const locks = new Map();
function filename(home) {
  return join(home, "transfer-receipts.json");
}
async function serialized(file, task) {
  const job = (locks.get(file) ?? Promise.resolve()).then(task, task);
  locks.set(file, job);
  try {
    return await job;
  } finally {
    if (locks.get(file) === job) locks.delete(file);
  }
}
async function read(file) {
  try {
    return entries.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw Error("receipts");
  }
}
async function append(file, entry) {
  const current = await read(file);
  const tmp = file + "." + randomUUID();
  try {
    await writeFile(
      tmp,
      JSON.stringify([receipt.parse(entry), ...current.slice(0, 99)]),
      { mode: 0o600, flag: "wx" },
    );
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}
function hostOf(input) {
  const url = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw Error("scheme");
  return url.hostname;
}
export function receiptFetch(home, studio, kind, send = fetch) {
  return async (input, init) => {
    const signal = init?.signal ?? input?.signal;
    signal?.throwIfAborted();
    if (!studio.history) return send(input, init);
    const at = Date.now();
    let status = "network";
    try {
      const result = await send(input, init);
      status = result.status;
      return result;
    } catch (e) {
      if (signal?.aborted || e?.name === "AbortError") status = "cancelled";
      throw e;
    } finally {
      if (studio.history) {
        const file = filename(home);
        try {
          const entry = { at, kind, host: hostOf(input), status };
          await serialized(file, () => append(file, entry));
        } catch {
          // Never turn a completed billable request into a retry because a local write failed.
          missed.add(file);
        }
      }
    }
  };
}
export async function receipts(home, input) {
  const { action } = receiptRequest.parse(input);
  const file = filename(home);
  return serialized(file, async () => {
    if (action === "clear") {
      await rm(file, { force: true });
      missed.delete(file);
    }
    return JSON.stringify({
      items: await read(file),
      missed: missed.has(file),
    });
  });
}

export async function recordNavigation(home, studio, url, kind = "navigation") {
  if (!studio.history) return;
  const file = filename(home);
  try {
    const entry = {
      at: Date.now(),
      kind,
      host: hostOf(url),
      status: "handoff",
    };
    await serialized(file, () => append(file, entry));
  } catch {
    missed.add(file);
  }
}
