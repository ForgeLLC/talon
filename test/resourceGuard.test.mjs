import test from "node:test";
import assert from "node:assert/strict";
test("RAM ve sıcaklık eşikleri, erteleme, iptal ve kilit", async () => {
  const calls = [];
  let temp = 90,
    free = 4000;
  globalThis.window = Object.assign(new EventTarget(), {
    clearTimeout,
    setTimeout,
    __TAURI_INTERNALS__: {
      invoke: async (name, { action }) => {
        assert.equal(name, "resource_action");
        calls.push(action);
        return action === "memory"
          ? free
          : action === "temperature"
            ? temp
            : true;
      },
    },
  });
  const { keepModel, releaseModel } = await import("../src/resourceGuard.ts");
  try {
    await keepModel("test", 80, 1024);
    await releaseModel("test");
    assert.deepEqual(calls, ["memory", "temperature"]);
    temp = 40;
    await keepModel("test", 80, 1024);
    assert.equal(calls.at(-1), "load");
    await releaseModel("test");
    assert.equal(calls.at(-1), "unload");
    free = 200;
    await keepModel("test", 80, 1024);
    assert.equal(calls.at(-1), "memory");
    window.dispatchEvent(new Event("talon-lock"));
    await assert.rejects(keepModel("test", -1, 1024));
  } finally {
    window.dispatchEvent(new Event("talon-lock"));
    delete globalThis.window;
  }
});
