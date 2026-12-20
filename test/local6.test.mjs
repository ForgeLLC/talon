import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/routineCompiler.ts";
import { planSpeech, rangeFor, revised } from "../src/strategy.ts";
test("Bileşik başlıklarda değişkenler yalnız veri olarak bağlanır", () => {
  const spec = {
    name: "Rapor",
    app: "Not Defteri",
    title: "{{firma}} - {{tarih}}.txt",
    script: "göster | Şehir | Edit",
  };
  const task = compile(spec);
  assert.deepEqual(task.fields, ["firma", "tarih"]);
  assert.equal(
    task.bind(
      new Map([
        ["firma", "Örnek"],
        ["tarih", "2026"],
      ]),
    ).title,
    "Örnek - 2026.txt",
  );
  assert.throws(() =>
    task.bind(
      new Map([
        ["firma", "|"],
        ["tarih", "x"],
      ]),
    ),
  );
  assert.throws(() => compile({ ...spec, title: "{{a}" }));
});
test("Türkçe düzeltme, olumsuzluk, sıra ve aralık", () => {
  assert.equal(
    revised("Mektubu Ayşe Kaya’ya, pardon Ece’ye gönder"),
    "Mektubu Ece’ye gönder",
  );
  assert.equal(revised("Ayşe’ye yok Ece’ye"), "Ece’ye");
  for (const cmd of [
    "kaydetmeyin",
    "sakın,çalıştırma",
    "gonderme",
    "paylaşmanı istemiyorum",
    "dosyayı kaldırmayın",
  ])
    assert.ok(planSpeech(cmd).blocked, cmd);
  assert.deepEqual(planSpeech("önce aşağı kaydır, ardından başa dön").steps, [
    "aşağı kaydır",
    "başa dön",
  ]);
  assert.deepEqual(planSpeech("aşağı kaydır ama silme ve gönderme").steps, [
    "aşağı kaydır",
  ]);
  assert.deepEqual(
    rangeFor(
      "a\n\nb\n\nc\n\nd",
      "dördüncü paragraftan metnin sonuna kadar seç",
    ),
    { start: 9, end: 10 },
  );
});
test("Isı eşiği, iptal, oturum kilidi, sensör hatası ve yeniden başlatma", async () => {
  let heat = 80,
    temp = 98,
    started = 0;
  globalThis.window = Object.assign(new EventTarget(), {
    __TAURI_INTERNALS__: {
      invoke: async (cmd) => {
        if (cmd === "preferences") return { documentHeat: heat };
        if (cmd === "resource_action") {
          if (!temp) throw Error();
          return temp;
        }
        if (cmd === "office_run") return ++started;
        throw Error(cmd);
      },
    },
  });
  try {
    const { runDocument, cancelDocument } =
      await import("../src/documentTask.ts");
    const start = () =>
      runDocument("Test", { op: 80, path: "", arg: "", other: "" });
    for (const stop of [
      cancelDocument,
      () => window.dispatchEvent(new Event("talon-lock")),
    ]) {
      const first = start();
      await new Promise((r) => setImmediate(r));
      await assert.rejects(start());
      await stop();
      await assert.rejects(first, /durduruldu/);
    }
    temp = 0;
    await assert.rejects(start(), /okunamadı/);
    assert.equal(started, 0);
    temp = 55;
    assert.equal(await start(), 1);
    heat = 0;
    temp = 0;
    assert.equal(await start(), 2);
  } finally {
    delete globalThis.window;
  }
});
