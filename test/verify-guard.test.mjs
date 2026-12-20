import { test } from "node:test";
import assert from "node:assert/strict";
import { guardAction, resolveAction } from "../src/outcomes.ts";
test("Sonucu alınmayan adım yinelenmez ve etkin kaydı kapatılamaz", async () => {
  const calls = [];
  let id,
    executions = 0;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args) => {
        assert.equal(cmd, "outcomes");
        calls.push(args.op);
        if (args.op === "hold") {
          if (id === args.id) throw "Bekleyen işlem";
          id = args.id;
        }
      },
    },
  };
  try {
    const run = () =>
      guardAction(
        "Yaz",
        ["belge", "alan"],
        async () => {
          executions++;
          await assert.rejects(resolveAction(id), /sürerken/);
          return "belirsiz";
        },
        (value) => value === "belirsiz",
      );
    assert.equal(await run(), "belirsiz");
    await assert.rejects(run(), /Bekleyen/);
    assert.deepEqual(calls, ["hold", "hold"]);
    assert.equal(executions, 1);
    await resolveAction(id);
    assert.deepEqual(calls, ["hold", "hold", "clear"]);
  } finally {
    delete globalThis.window;
  }
});
