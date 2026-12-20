import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { build } from "esbuild";
async function fixture(t) {
  const baseHome = await mkdtemp(join(tmpdir(), "talon-spaces-"));
  t.after(() => rm(baseHome, { recursive: true, force: true }));
  const outfile = join(baseHome, "spaces.mjs");
  await build({
    entryPoints: ["portable/desktop/spaces-store.mjs"],
    platform: "node",
    format: "esm",
    bundle: true,
    outfile,
  });
  const { openSpace, switchSpace } = await import(pathToFileURL(outfile).href);
  const current = () => openSpace(baseHome);
  const events = [];
  const change = (target, extra = {}) =>
    switchSpace(
      { type: "space", target },
      {
        baseHome,
        space: current().space,
        studio: { offline: true },
        choose: (_, en) => en,
        confirm: async () => events.push("confirm"),
        locked: () => false,
        disconnect: () => events.push("disconnect"),
        app: {
          relaunch: () => events.push("relaunch"),
          exit: () => events.push("exit"),
        },
        ...extra,
      },
    );
  return { current, change, baseHome, events };
}
test("Legacy files remain personal, switching isolates files and carries the offline lock", async (t) => {
  const { current, change, baseHome, events } = await fixture(t);
  assert.equal(current().home, baseHome);
  await writeFile(join(baseHome, "tasks.json"), "private");
  await change("work");
  assert.deepEqual(events, ["confirm", "disconnect", "relaunch", "exit"]);
  const work = current();
  assert.equal(work.space, "work");
  assert.equal(
    JSON.parse(await readFile(join(work.home, "studio.json"), "utf8")).offline,
    true,
  );
  await assert.rejects(readFile(join(work.home, "tasks.json")));
  await change("study");
  assert.notEqual(work.home, current().home);
  await change("personal", { studio: { offline: false } });
  assert.equal(
    await readFile(join(current().home, "tasks.json"), "utf8"),
    "private",
  );
});
test("Declined, locked and invalid workspace changes do not restart Talon", async (t) => {
  const { current, change, events } = await fixture(t);
  await assert.rejects(change("../other"));
  await assert.rejects(change("work", { locked: () => true }));
  await assert.rejects(
    change("work", {
      confirm: async () => {
        throw Error("cancelled");
      },
    }),
  );
  assert.deepEqual(events, []);
  assert.equal(current().space, "personal");
});
