import { test } from "node:test";
import assert from "node:assert/strict";
import {
  spokenNumbers,
  speechChunk,
  captionIndex,
  splitPartial,
  learnedPair,
  matchesEcho,
} from "../src/voiceLanguage.ts";
test("Türkçe tarih, tutar, telefon ve doğrulama", () => {
  assert.equal(
    spokenNumbers("yirmi beş aralık iki bin yirmi altı"),
    "25.12.2026",
  );
  assert.equal(
    spokenNumbers("bin iki yüz yirmi üç lira otuz beş kuruş"),
    "1223,35 TL",
  );
  assert.equal(
    spokenNumbers("sıfır beş üç iki bir iki üç dört beş altı yedi"),
    "05321234567",
  );
  assert.equal(spokenNumbers("bir dosya aç"), "bir dosya aç");
});
test("Dikte öğrenimi ve sabit kelimeler", () => {
  assert.deepEqual(splitPartial("Talon yeni sek", "Talon yeni sekme"), {
    stable: "Talon yeni",
    pending: "sekme",
  });
  assert.equal(
    learnedPair("talın=talon", "Talın yerine Talon yaz").dictionary,
    "Talın=Talon",
  );
  assert.equal(learnedPair("", "bunu sil"), null);
});
test("Kelime sınırları ve uzun okuma", () => {
  assert.equal(
    captionIndex(
      "Merhaba güzel dünya",
      [
        [0, 0],
        [0.2, 8],
        [1.2, 14],
      ],
      0.21,
      2,
    ),
    1,
  );
  const t = "Talon ekran okuma ".repeat(50).trim();
  const c = speechChunk(t);
  assert.equal(c.text + " " + c.rest, t);
  assert.ok(c.text.length <= 320);
});
test("Gecikmiş oynatım yankısı ve farklı mikrofon sesi", () => {
  const reference = Float32Array.from({ length: 8000 }, (_, i) =>
    Math.sin((i * i) / 100),
  );
  assert.equal(
    matchesEcho(
      reference.slice(1400, 1912).map((v) => 0.3 * v),
      reference,
      3000,
    ),
    true,
  );
  assert.equal(
    matchesEcho(
      Float32Array.from({ length: 512 }, (_, i) => Math.cos(i / 19)),
      reference,
      3000,
    ),
    false,
  );
});
