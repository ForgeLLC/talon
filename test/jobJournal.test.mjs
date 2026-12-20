import { test } from "node:test";
import assert from "node:assert/strict";
import { createJournal, remainder } from "../src/jobJournal.ts";
test("İşlem sonrası kesinti kalan adımları onaya bırakır", async () => {
  const rows = new Map();
  const persist = async (op, id, data) => {
    if (op === "put") rows.set(id, data);
    if (op === "remove") rows.delete(id);
    return [...rows.values()];
  };
  const first = createJournal(persist);
  const job = first.start(
    "önce aşağı kaydır sonra yukarı kaydır sonra başa dön",
  );
  const steps = ["aşağı kaydır", "yukarı kaydır", "başa dön"];
  await job.checkpoint(steps, 0, true);
  await job.checkpoint(steps, 1, false);
  await job.checkpoint(steps, 1, true);
  const next = createJournal(persist);
  await next.load();
  const [row] = next.snapshot().rows;
  assert.equal(row.status, "paused");
  assert.equal(
    remainder(row),
    "bana göstererek yap yukarı kaydır, sonra başa dön",
  );
  assert.equal(remainder(row, true), "bana göstererek yap başa dön");
  next.review(row);
  assert.equal(next.snapshot().rows[0].status, "review");
});
test("Sırayı yinelenen komutlar büyütmez, iptal geç sonuçları yoksayar", async () => {
  const j = createJournal();
  const command = j.start("ilk");
  j.start("ikinci");
  j.start("ikinci");
  assert.equal(j.snapshot().rows.length, 2);
  await j.cancel();
  await command.done();
  assert.equal(j.snapshot().rows[1].status, "cancelled");
  const queued = j.start("ikinci");
  await queued.done("Önizleme · İşlem uygulanmadı");
  assert.equal(j.snapshot().rows.length, 2);
  assert.equal(j.snapshot().rows[0].status, "preview");
});
test("Korunan kaydın başarısızlığı adımı engeller", async () => {
  const j = createJournal(async () => {
    throw Error("offline");
  });
  const job = j.start("aşağı kaydır");
  await assert.rejects(job.checkpoint(["aşağı kaydır"], 0, true));
  assert.ok(j.snapshot().error);
});
test("Kesilmiş dizinin aynısı doğrudan çalıştırılamaz", async () => {
  const j = createJournal();
  const job = j.start("Aşağı kaydır sonra yukarı kaydır");
  assert.equal(j.hasActive(), true);
  await job.checkpoint(["aşağı kaydır", "yukarı kaydır"], 1, true);
  await j.pause();
  assert.equal(j.start("aşağı kaydır sonra yukarı kaydır"), undefined);
  assert.equal(j.hasActive(), false);
  const [row] = j.snapshot().rows;
  j.review(row);
  assert.ok(j.start(remainder(row)));
});
test("Rehber kesildiğinde yalnızca kalan adım tekrar onaylanır", async () => {
  const { build } = await import("esbuild");
  const bundle = await build({
    entryPoints: ["src/deskVoice.ts"],
    write: false,
    bundle: true,
    platform: "browser",
    format: "esm",
    minify: true,
  });
  const calls = [];
  const oldWindow = globalThis.window,
    oldConfirm = globalThis.confirm;
  try {
    globalThis.window = {
      addEventListener() {},
      __TAURI_INTERNALS__: {
        invoke: async (cmd, payload) => {
          calls.push([cmd, payload.action]);
          return true;
        },
      },
    };
    globalThis.confirm = () => true;
    const { guided } = await import(
      "data:text/javascript;base64," +
        Buffer.from(bundle.outputFiles[0].contents).toString("base64")
    );
    const j = createJournal();
    const text = "aşağı kaydır sonra yukarı kaydır";
    let running = true;
    const job = j.start(text);
    const result = await guided(
      text,
      true,
      () => running,
      undefined,
      async (...args) => {
        await job.checkpoint(...args);
        if (!args[2]) running = false;
      },
    );
    await job.done(result);
    const [row] = j.snapshot().rows;
    assert.equal(row.status, "paused");
    assert.equal(row.completed, 1);
    assert.equal(row.inFlight, false);
    const next = remainder(row);
    j.review(row);
    const resumed = j.start(next);
    const final = await guided(
      next,
      true,
      () => true,
      undefined,
      resumed.checkpoint,
    );
    await resumed.done(final);
    assert.equal(j.snapshot().rows[0].status, "done");
    assert.deepEqual(calls, [
      ["navigate", "down"],
      ["navigate", "up"],
    ]);
    const pending = j.start(text);
    const interrupted = await guided(
      text,
      true,
      () => calls.length === 2,
      undefined,
      pending.checkpoint,
    );
    await pending.done(interrupted);
    assert.equal(j.snapshot().rows[0].inFlight, true);
    assert.equal(j.snapshot().rows[0].completed, 0);
    assert.equal(j.start(text), undefined);
  } finally {
    globalThis.window = oldWindow;
    globalThis.confirm = oldConfirm;
  }
});
test("Taslağa alınan komut yeniden başlatılınca kuyrukta ikilenmez", async () => {
  const rows = new Map();
  const persist = async (op, id, data) => {
    if (op === "put") rows.set(id, data);
    return [...rows.values()];
  };
  const j = createJournal(persist);
  await j.load();
  j.queue("İkinci pencereye geç");
  j.review(j.snapshot().rows[0]);
  const reopen = createJournal(persist);
  await reopen.load();
  assert.equal(reopen.snapshot().rows[0].status, "draft");
  const task = reopen.start("İkinci pencereye geç");
  await task.done();
  const last = createJournal(persist);
  await last.load();
  assert.deepEqual(
    last.snapshot().rows.map((row) => row.status),
    ["done"],
  );
});
