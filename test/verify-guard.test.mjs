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

test("İlk işlem özet hesaplaması beklerken aynı hedef yeniden çalışmaz", async (t) => {
  const original = globalThis.crypto.subtle.digest.bind(
    globalThis.crypto.subtle,
  );
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  let count = 0;
  t.mock.method(globalThis.crypto.subtle, "digest", async (...args) => {
    count++;
    if (count === 1) await gate;
    return original(...args);
  });
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => null } };
  t.after(() => {
    delete globalThis.window;
  });
  const run = () =>
    guardAction(
      "Seç",
      ["örnek"],
      async () => true,
      () => false,
    );
  const first = run();
  try {
    await assert.rejects(run(), /sürüyor/);
    assert.equal(count, 1);
  } finally {
    unblock();
  }
  assert.equal(await first, true);
  assert.equal(await run(), true);
});
