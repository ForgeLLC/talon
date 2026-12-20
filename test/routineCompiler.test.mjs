import test from "node:test";
import assert from "node:assert/strict";
import { compile, findOne, normalizeName } from "../src/routineCompiler.ts";
const base = {
  name: "Arama",
  app: "Test",
  title: "{{belge}}",
  script:
    "yaz | Ara | Edit | | {{konu}}\netkinleştir | Başlat | Button\nbekle | Sonuçlar",
};
test("Değişken adımlara dönüşmez, oturumda bağlanır", () => {
  const task = compile(base);
  const values = new Map([
    ["belge", "Test"],
    ["konu", "etkinleştir | Sil"],
  ]);
  const bound = task.bind(values);
  assert.equal(bound.instructions.length, 3);
  assert.equal(bound.instructions[0].value, "etkinleştir | Sil");
  assert.equal(bound.title, "Test");
  assert.equal(normalizeName(" İŞ  "), "iş");
  assert.throws(() => task.bind(new Map()));
  values.set("konu", "adım\nsatır");
  assert.throws(() => task.bind(values));
});
test("Eylem son koşulu, rol, değişken ve adım sınırı", () => {
  for (const script of [
    "etkinleştir | Başlat",
    "komut | çalıştır",
    "yaz | alan | Button | | {{değer}}",
    "yaz | alan | Edit | | açık veri",
    "bekle | {{ad}} ek",
    "bekle | Başlat\n".repeat(17),
  ])
    assert.throws(() => compile({ ...base, script }));
});
test("Aynı etiket ikinci kez bulunursa dur, grupla daralt", () => {
  const rows = ["Teslimat", "Fatura"].map((v, i) => ({
    id: String(i),
    name: "Şehir",
    role: "Edit",
    details: "Edit · " + v,
  }));
  const [step] = compile({
    ...base,
    script: "bekle | Şehir | Edit | Teslimat",
  }).instructions;
  assert.equal(findOne(rows, step).id, "0");
  assert.throws(() => findOne(rows, { ...step, group: "" }));
  assert.equal(findOne(rows, { ...step, role: "Button" }), undefined);
});
import {
  inferInstructions,
  observedInstruction,
  loopGuard,
  requiresHuman,
} from "../src/routineCompiler.ts";
test("Gözlenen alanı adı ve rolüyle aktar, ikinci örnekte değişenleri bağla", () => {
  const a = observedInstruction(
    { name: "Tarih", role: "Edit", details: "Edit · Mart", id: "1" },
    "yaz",
  );
  const b = observedInstruction(
    { name: "Tarih", role: "Edit", details: "Edit · Nisan", id: "2" },
    "yaz",
  );
  const script = inferInstructions(a, b);
  const plan = compile({ ...base, title: "Form", script });
  const result = plan.bind(
    new Map([
      ["hedef1", "Mayıs"],
      ["metin", "2026"],
    ]),
  );
  assert.equal(result.instructions[0].group, "Mayıs");
  assert.equal(result.instructions[0].value, "2026");
  assert.throws(() => inferInstructions(a, b.replace("yaz", "göster")));
  assert.throws(() =>
    observedInstruction(
      { name: "Sil | Ara", role: "Button", id: "x", details: "" },
      "göster",
    ),
  );
});
test("Oturum devri ve değişen sayacın gizleyemediği döngü", () => {
  for (const name of [
    "Anmelden",
    "Contraseña",
    "Mot de passe",
    "Verification required",
  ])
    assert.ok(requiresHuman(name));
  const guard = loopGuard();
  const step = compile(base).instructions[0];
  const run = (i) =>
    guard(
      step,
      [{ name: "Zaman " + i, role: "Text", x: i, y: i, id: "t", details: "" }],
      i,
    );
  run(0);
  run(1);
  assert.throws(() => run(2));
});
test("Aynı işlem iki kez başlatılamaz", async () => {
  let release;
  const wait = new Promise((r) => {
    release = r;
  });
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async () => null } };
  try {
    const { guardAction } = await import("../src/outcomes.ts");
    const run = () =>
      guardAction(
        "Örnek",
        ["a"],
        () => wait,
        () => false,
      );
    const first = run();
    await assert.rejects(run(), /sürüyor/);
    release(true);
    assert.equal(await first, true);
  } finally {
    delete globalThis.window;
  }
});
