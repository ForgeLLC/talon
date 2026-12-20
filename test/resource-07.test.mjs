import test from "node:test";
import assert from "node:assert/strict";
import { activity, activities } from "../src/workload.ts";
const turn = () => new Promise((r) => setImmediate(r));
test("İş yükü durdurma idempotenttir", () => {
  let count = 0;
  const job = activity("Test", "Bekliyor", () => {
    count++;
  });
  const cancel = activities()[0].cancel;
  cancel();
  cancel();
  job.update("Geç güncelleme");
  assert.equal(count, 1);
  assert.equal(activities()[0].reason, "Durdurma istendi");
  job.done();
  job.done();
  cancel();
  assert.equal(count, 1);
  assert.equal(activities().length, 0);
});
test("Kilit, yanıt bekleyen sensör, etkin inceleme ve geç model", async () => {
  const actions = [];
  let mode = "slow",
    finish;
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args) => {
        actions.push(args?.action ?? cmd);
        if (cmd === "preferences") return { documentHeat: 80 };
        if (
          cmd === "office_run" ||
          args?.action === "load" ||
          (mode === "slow" && args?.action === "temperature")
        )
          return new Promise((resolve) => (finish = resolve));
        if (args?.action === "memory") return 8192;
        if (args?.action === "temperature") return 42;
        if (cmd === "office_cancel") finish("geç sonuç");
        return true;
      },
    },
  });
  try {
    const { keepModel } = await import("../src/resourceGuard.ts");
    const { runDocument, cancelDocument } =
      await import("../src/documentTask.ts");
    const run = () =>
      runDocument("Test", { op: 80, path: "", arg: "", other: "" });
    const slow = run();
    await turn();
    await cancelDocument();
    await assert.rejects(slow, /durduruldu/);
    finish(38);
    await turn();
    assert.ok(!actions.includes("office_run"));
    mode = "fast";
    const fast = run();
    await turn();
    window.dispatchEvent(new Event("talon-lock"));
    await assert.rejects(fast, /Oturum/);
    assert.equal(actions.at(-1), "office_cancel");
    const load = keepModel("test", 80, 100);
    await turn();
    window.dispatchEvent(new Event("talon-lock"));
    finish(true);
    await load;
    assert.deepEqual(actions.slice(-2), ["load", "unload"]);
  } finally {
    delete globalThis.window;
  }
});
