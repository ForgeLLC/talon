import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
const steps = [
  { action: "question", prompt: "Open calculator?", when: "always" },
  { action: "calculator", prompt: "", when: "yes" },
  { action: "editor", prompt: "", when: "no" },
  { action: "system", prompt: "", when: "always" },
];
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "talon-flow-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const outfile = join(home, "flow.mjs");
  await build({
    entryPoints: ["portable/desktop/flow-store.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { flow } = await import(pathToFileURL(outfile).href);
  return async (req, run) =>
    JSON.parse(
      await flow(
        home,
        { type: "flow", ...req },
        run,
        new AbortController().signal,
      ),
    ).items[0];
}
for (const answer of [true, false])
  test(
    "Portable workflow follows answer " + answer + " and prevents stale replay",
    async (t) => {
      const call = await fixture(t);
      const { id } = await call({
        action: "save",
        definition: { name: "Example", steps },
      });
      const step = await call({ action: "answer", id, index: 0, answer });
      assert.equal(step.index, answer ? 1 : 2);
      assert.equal((await call({ action: "list" })).answer, answer);
      const req = { action: "step", id, index: step.index };
      const next = await call(req, async (text, save) => {
        assert.equal(text, answer ? "calculator" : "editor");
        await save(0, true);
        await save(1, false);
        return "OK";
      });
      assert.equal(next.index, 3);
      await assert.rejects(
        call(req, () => assert.fail()),
        /stale/,
      );
      const done = await call(
        { action: "step", id, index: 3 },
        async (_, save) => {
          await save(1, false);
          return "OK";
        },
      );
      assert.equal(done.index, 4);
      await assert.rejects(
        call({ action: "step", id, index: 4 }, () => assert.fail()),
        /stale/,
      );
    },
  );
test("Interrupted launch requires explicit verification before moving forward", async (t) => {
  const call = await fixture(t);
  const { id } = await call({
    action: "save",
    definition: { name: "Example", steps },
  });
  await call({ action: "answer", id, index: 0, answer: true });
  const req = { id, index: 1, action: "step" };
  await assert.rejects(
    call(req, async (_, save) => {
      await save(0, true);
      throw Error("interrupted");
    }),
    /interrupted/,
  );
  assert.equal((await call({ action: "list" })).pending, true);
  await assert.rejects(
    call(req, () => assert.fail()),
    /uncertain/,
  );
  assert.equal((await call({ ...req, action: "verify" })).index, 3);
});
test("Unknown actions and unbound conditions rejected", async (t) => {
  const call = await fixture(t);
  const save = (steps) =>
    call({ action: "save", definition: { name: "Test", steps } });
  await assert.rejects(save([steps[1]]));
  await assert.rejects(save([{ ...steps[3], action: "shell" }]));
  await assert.rejects(save(Array(17).fill(steps[3])));
});
