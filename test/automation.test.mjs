import test from "node:test";
import assert from "node:assert/strict";
import {
  literal,
  rangeFor,
  revised,
  planSpeech,
  circuit,
  repeated,
  variables,
} from "../src/strategy.ts";
import { report, rows, parseRecords } from "../src/records.ts";
test("Dikte, talimat ve vazgeçme ayrımı", () => {
  assert.equal(literal("tırnak içinde pencereyi kapat yaz"), "pencereyi kapat");
  assert.equal(literal("harf kodla Ankara, Bursa, Çanakkale"), "ABÇ");
  assert.equal(
    revised("Mektubu Ayşe’ye, yok Ece’ye gönder"),
    "Mektubu Ece’ye gönder",
  );
  assert.deepEqual(planSpeech("önce indir, sonra aç, ama paylaşma"), {
    teach: true,
    blocked: false,
    steps: ["indir", "aç"],
    transfer: true,
  });
  for (const phrase of [
    "sil me",
    "gönder-me",
    "sil…",
    "gönder m",
    "gönder... me",
    "önce indir sonra aç ama paylaşma ve gönder",
  ])
    assert.ok(planSpeech(phrase).blocked, phrase);
  assert.equal(planSpeech("sakın gönderme").blocked, true);
  assert.deepEqual(planSpeech("önce aşağı kaydır, sonra yukarı kaydır").steps, [
    "aşağı kaydır",
    "yukarı kaydır",
  ]);
  const text = "A\n\nİğde\n\n# Başlık\nAlt";
  const { start, end } = rangeFor(
    text,
    "ikinci paragraftan başlığın sonuna kadar seç",
  );
  assert.equal(text.slice(start, end), "İğde\n\n# Başlık");
});
test("Döngü ve bekleme sınırları", () => {
  assert.equal(repeated(["a", "b", "a", "b", "a"], "b"), true);
  const c = circuit();
  for (let i = 0; i < 3; i++) {
    c.check("x", 1);
    c.end("x", true, 1);
  }
  assert.throws(() => c.check("x", 200));
  c.check("y", 200);
  c.check("x", 61000);
  assert.throws(() => c.check("x", 61001));
  c.end("x", false);
  c.check("x", 61002);
  assert.equal(
    variables("A dosyasını aç", "B dosyasını aç"),
    "{alan1} dosyasını aç",
  );
});
test("CRM, destek ve süreler", () => {
  const x = { ad: "İpek", kurum: "K", numara: "007" };
  assert.equal(
    report(0, [x], [{ ...x, numara: "008" }])[0].sonuç,
    "Kayıt bulunamadı",
  );
  assert.equal(report(1, [x, x], [])[0].adet, 2);
  const t = { ürün: "a", sürüm: 1, konu: "i" };
  assert.equal(report(2, [t], [{ ...t, ekip: "Destek" }])[0].ekip, "Destek");
  assert.equal(
    report(
      3,
      [{ id: "1", açılış: "2026-01-02T00:00:00Z", hedefDakika: 40 }],
      [],
      "",
      Date.parse("2026-01-02T01:00:00Z"),
    )[0].kalan,
    -20,
  );
});
test("Aktarım ve iş akışı kapıları", () => {
  assert.match(
    report(
      4,
      [{ id: 1, durum: "a" }],
      [{ id: 1, kaynak: "a", hedef: "b", zorunlu: "sahip" }],
    )[0].sonuç,
    /Eksik/,
  );
  assert.deepEqual(
    report(
      5,
      [{ t: "2026-12-10" }],
      [{ kaynak: "t", hedef: "Gün", tür: "tarih" }],
    ),
    [{ Gün: "2026-12-10" }],
  );
  assert.throws(() =>
    report(
      10,
      [{ fiyat: 12, para: "TRY" }],
      [{ alan: "fiyat", tür: "para", birim: "USD" }],
    ),
  );
  assert.throws(() => rows.parse(JSON.parse('[{"__proto__":1}]')));
  assert.equal(
    report(9, [{ id: 1, sürüm: 2 }], [{ id: 1, sürüm: 3 }]).length,
    1,
  );
});
test("Stok, sipariş, masraf", () => {
  assert.equal(
    report(6, [{ kod: "abc", miktar: 3 }], [{ kod: "abc", miktar: 2 }])[0].fark,
    1,
  );
  assert.equal(
    report(
      7,
      [
        { sipariş: "A", tarih: "2025-01-01" },
        { sipariş: "A", tarih: "2026-01-01" },
      ],
      [],
      "A",
    )[0].tarih,
    "2026-01-01",
  );
  const f = { tarih: "2026-11-24", tutar: 80, para: "TL" };
  assert.equal(report(8, [f], [f, f])[0].sonuç, "Elle incele");
});

test("Türkçe CSV, yinelenen fişler ve değişken uzunluk", () => {
  const [row] = parseRecords(
    "a.csv",
    'kod;tutar;tarih;ad\n007;12,35;30.10.2026;"A;B"',
  );
  assert.deepEqual(row, {
    kod: "007",
    tutar: 12.35,
    tarih: "2026-10-30",
    ad: "A;B",
  });
  assert.throws(() => parseRecords("a.csv", "kod;kod\na;b"));
  assert.throws(() => parseRecords("a.csv", "kod;tarih\na;31.02.2026"));
  const item = { ...row, para: "TRY" };
  assert.deepEqual(
    report(8, [item, item], [item]).map((r) => r.sonuç),
    ["Elle incele", "Elle incele"],
  );
  assert.equal(
    variables("Ayşe Kaya için rapor", "Ali için rapor"),
    "{alan1} için rapor",
  );
  assert.equal(
    report(
      1,
      [
        { ad: "a", kurum: "k", eposta: "a@k" },
        { ad: "b", kurum: "k", eposta: "a@k" },
      ],
      [],
    )[0].adet,
    2,
  );
});

test("Olumsuz ek yalnız izinli gezinmeyle birlikte ele alınır", () => {
  assert.deepEqual(
    planSpeech("önce aşağı kaydır, sonra yakınlaştır ama paylaşma").steps,
    ["aşağı kaydır", "yakınlaştır"],
  );
  assert.ok(planSpeech("önce gönder, sonra kapat ama paylaşma").blocked);
  assert.ok(planSpeech("tıklamayın").blocked);
});
