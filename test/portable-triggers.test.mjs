import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { build } from "esbuild";
test("Opt-in reminders persist without executing steps, skip or flag missed days and require stable new files", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "talon-reminders-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const outfile = join(home, "reminders.mjs");
  await build({
    entryPoints: ["portable/desktop/triggers.mjs"],
    platform: "node",
    format: "esm",
    external: ["electron"],
    bundle: true,
    outfile,
  });
  const {
    triggerTool,
    windowAppeared,
    linuxTitles,
    due,
    newStable,
    nextLocal,
  } = await import(pathToFileURL(outfile).href);
  const id = randomUUID(),
    file = join(home, "flows.json");
  const initial = JSON.stringify([
    {
      id,
      definition: {
        name: "Example",
        steps: [{ action: "calculator", prompt: "", when: "always" }],
      },
      index: 0,
      answer: null,
      pending: false,
    },
  ]);
  await writeFile(file, initial);
  const call = async (fields) =>
    JSON.parse(
      await triggerTool(
        { type: "trigger", ...fields },
        { home, signal: new AbortController().signal },
      ),
    );
  assert.deepEqual(
    [
      ...linuxTitles(
        "0xFE312  -1    desktop   Açık dosya\n0x04200 0 host Talon",
      ),
    ],
    ["Açık dosya", "Talon"],
  );
  const states = new Map(),
    windowItem = { title: "Demo", pending: false, id };
  const visible = new Set(["Demo"]),
    empty = new Set();
  assert.equal(windowAppeared(states, windowItem, visible, true), false);
  assert.equal(windowAppeared(states, windowItem, empty, false), false);
  assert.equal(windowAppeared(states, windowItem, visible, false), true);
  assert.equal(windowAppeared(states, windowItem, visible, false), false);
  await assert.rejects(call({ action: "window", id, title: "" }));
  const req = { action: "time", id, at: "13:30", missed: "ask" };
  await assert.rejects(call({ ...req, at: "24:00" }));
  await assert.rejects(call({ ...req, id: randomUUID() }));
  await assert.rejects(call({ action: "folder", id, folder: "unexpected" }));
  const [item] = await call(req);
  assert.deepEqual(await call({ action: "list" }), [item]);
  const now = new Date(2026, 0, 7, 13, 31).getTime();
  assert.equal(nextLocal(req.at, now), new Date(2026, 0, 8, 13, 30).getTime());
  const skip = { ...item, next: now - 120000, missed: "skip" };
  assert.equal(due(skip, now), false);
  assert.ok(skip.next > now);
  const ask = { ...item, next: now - 120000 };
  assert.equal(due(ask, now), true);
  assert.equal(ask.pending, true);
  assert.equal(due(ask, now + 1), false);
  let state = newStable(undefined, new Map([["old", "1"]]));
  const current = new Map([
    ["old", "2"],
    ["new", "1"],
  ]);
  state = newStable(state, current);
  assert.equal(state.changed, false);
  current.set("new", "2");
  state = newStable(state, current);
  assert.equal(state.changed, false);
  state = newStable(state, current);
  assert.equal(state.changed, true);
  assert.equal(newStable(state, current).changed, false);
  assert.deepEqual(await call({ action: "remove", id }), []);
  assert.equal(await readFile(file, "utf8"), initial);
});
