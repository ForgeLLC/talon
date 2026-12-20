import assert from "node:assert/strict";
import test from "node:test";
import {
  comparison,
  restricted,
  screenSchema,
  changedRegion,
} from "../src/screenPolicy.ts";

test("Ekran paylaşımı tek kullanımlık incelemeyle başlar", () => {
  const config = screenSchema.parse({});
  assert.equal(config.once, true);
  assert.equal(config.review, true);
  assert.equal(config.source, "");
  for (const value of [
    "T.C. SAĞLIK",
    "E-Nabız",
    "İnternet Şubesi",
    "oturum.isbank.com.tr",
    "eNabiz.gov.tr",
  ])
    assert.equal(restricted(value, config.blocked), true, value);
  assert.equal(restricted("Talon · Görevler", config.blocked), false);
  assert.equal(restricted("my.private.example", "private.example"), true);
});
test("Kare farkı küçük sıkıştırma değişimini dışarıda bırakır", () => {
  const before = {
    width: 100,
    height: 100,
    data: new Uint8ClampedArray(40000),
  };
  const after = structuredClone(before);
  after.data[0] = 12;
  assert.throws(() => changedRegion(after, before));
  after.data[4 * (34 * 100 + 25)] = 252;
  after.data[4 * (55 * 100 + 49) + 2] = 55;
  assert.deepEqual(changedRegion(after, before), {
    x: 13,
    y: 22,
    right: 49,
    bottom: 55,
  });
});

test("Özet kaynak kimliklerini doğrular ve koşulları kaynak metnine göre karşılaştırır", () => {
  const pages = [
    { text: "250 TL\n21/01/2027\nİade süresi 15 gün" },
    { text: "Ürün 300 TL" },
  ];
  const a = {
    source: 1,
    price: "250 TL",
    summary: "Kaynak A",
    terms: "15 gün",
    date: "21/01/2027",
  };
  const b = { ...a, source: 2, summary: "Kaynak B", price: "300 TL" };
  const out = comparison(pages, JSON.stringify([b, a]));
  assert.equal(out[0].summary, "Kaynak A");
  assert.equal(out[1].price, "300 TL");
  for (const bad of [
    "<script>",
    JSON.stringify([a, a]),
    JSON.stringify([b, { ...a, source: 3 }]),
  ]) {
    const local = comparison(pages, bad);
    assert.equal(local[0].local, true);
    assert.equal(local[0].price, "250 TL");
    assert.equal(local[0].date, "21/01/2027");
    assert.equal(local[0].terms, "İade süresi 15 gün");
  }
});
