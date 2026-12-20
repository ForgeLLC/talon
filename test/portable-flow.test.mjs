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
  return async (req, run, dispatch) =>
    JSON.parse(
      await flow(
        home,
        { type: "flow", ...req },
        run,
        new AbortController().signal,
        dispatch,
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

test("Browser and local tools route through the reviewed dispatcher with stale and interrupted action checks", async (t) => {
  const call = await fixture(t);
  const definition = {
    name: "Browser tools",
    steps: [
      {
        action: "openPage",
        prompt: "https://example.invalid/",
        when: "always",
      },
      { action: "readPage", prompt: "", when: "always" },
      { action: "devices", prompt: "", when: "always" },
    ],
  };
  for (const prompt of [
    "file:///test",
    "https://user@example.invalid",
    "https://example.invalid/?token=data",
  ])
    await assert.rejects(
      call({
        action: "save",
        definition: {
          ...definition,
          steps: [{ ...definition.steps[0], prompt }],
        },
      }),
    );
  const { id } = await call({ action: "save", definition });
  const step = { action: "step", index: 0, id };
  await assert.rejects(
    call(step, null, async (req) => {
      assert.equal(req.type, "browser");
      assert.equal(req.action, "open");
      throw Error("interrupted");
    }),
    /interrupted/,
  );
  await assert.rejects(
    call(step, null, () => assert.fail()),
    /uncertain/,
  );
  await call({ ...step, action: "verify" });
  await assert.rejects(
    call(step, null, () => assert.fail()),
    /stale/,
  );
  const read = await call({ ...step, index: 1 }, null, async (req) => {
    assert.equal(req.action, "read");
    return "contents";
  });
  assert.equal(read.index, 2);
  const done = await call({ ...step, index: 2 }, null, async (req) => {
    assert.deepEqual(req, { type: "system", action: "devices" });
    return JSON.stringify({ message: "yes", items: [] });
  });
  assert.equal(done.index, 3);
});

test("Workflow revisions retain the previous definition and start independently", async (t) => {
  const call = await fixture(t);
  const first = await call({
    action: "save",
    definition: { name: "A", steps },
  });
  const second = await call({
    action: "save",
    previous: first.id,
    definition: { name: "B", steps: [steps[3]] },
  });
  assert.equal(second.revision, 2);
  assert.equal(second.previous, first.id);
  assert.notEqual(second.id, first.id);
  assert.equal(second.index, 0);
  assert.equal(
    (await call({ action: "remove", id: second.id, index: 0 })).definition.name,
    "A",
  );
  await assert.rejects(
    call({ action: "save", previous: second.id, definition: first.definition }),
    /stale/,
  );
});
test("Only known launchers are dispatched and interrupted launches cannot replay", async (t) => {
  const call = await fixture(t);
  const { id } = await call({
    action: "save",
    definition: {
      name: "Launch",
      steps: [{ action: "explorer", prompt: "", when: "always" }],
    },
  });
  const req = { action: "step", id, index: 0 };
  let count = 0;
  await assert.rejects(
    call(req, null, async (cmd) => {
      count++;
      assert.deepEqual(cmd, { type: "run_tool", tool: "explorer" });
      throw Error("interrupted");
    }),
    /interrupted/,
  );
  await assert.rejects(
    call(req, null, async () => {
      count++;
    }),
    /uncertain/,
  );
  assert.equal(count, 1);
  const home = await mkdtemp(join(tmpdir(), "talon-launch-")),
    outfile = join(home, "launch.mjs");
  t.after(() => rm(home, { recursive: true, force: true }));
  await build({
    entryPoints: ["portable/desktop/flow-launch.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { resolveTool } = await import(pathToFileURL(outfile).href);
  const command = { type: "run_tool", tool: "explorer" };
  assert.deepEqual(await resolveTool(command, "darwin"), [
    "/usr/bin/open",
    "-b",
    "com.apple.finder",
  ]);
  assert.deepEqual(
    await resolveTool(command, "linux", (p) => p.endsWith("/thunar")),
    ["/usr/bin/thunar"],
  );
  await assert.rejects(
    resolveTool({ ...command, tool: "/bin/sh" }, "linux", () => true),
  );
});
