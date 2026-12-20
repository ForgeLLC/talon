import test from "node:test";
import assert from "node:assert/strict";
import {
  voiceSchema,
  afterWake,
  rewrite,
  dictate,
  replaceWords,
  pauseFrames,
  readableNumbers,
} from "../src/voice.ts";
const base = voiceSchema.parse({});
test("Bağımsız mikrofon eşikleri ve sınırlı ses ayarları", () => {
  const settings = voiceSchema.parse({ desk: { threshold: 0.05 } });
  assert.equal(settings.headset.threshold, 0.009);
  assert.equal(settings.desk.threshold, 0.05);
  assert.equal(voiceSchema.safeParse({ pace: 50 }).success, false);
  assert.equal(voiceSchema.safeParse({ pause: 0 }).success, false);
});
test("Uyandırma yalnızca komutun başındaki tam sözle çalışır", () => {
  assert.equal(afterWake("Hey Talon, geri git.", "hey talon"), "geri git.");
  for (const phrase of [
    "Hey Taloncu geri git",
    "bir hey Talon",
    "hey Talon",
    "",
    "hey",
  ])
    assert.equal(afterWake(phrase, "Hey Talon"), "");
});
test("Sözlük tam kelime ve Türkçe karakterleri korur", () => {
  assert.equal(
    replaceWords(
      "İzmir İzmirli bir C++ API",
      "izmir=İZMİR\nC++=si artı artı\nAPI=ey pi ay",
    ),
    "İZMİR İzmirli bir si artı artı ey pi ay",
  );
  assert.equal(replaceWords("A B", "A=B\nB=C"), "B C");
  assert.equal(
    rewrite("Talın git hub API.", { ...base, dictionary: "talın=Talon" }),
    "Talon GitHub API",
  );
  assert.equal(
    rewrite("notlar.", { ...base, aliases: "notlar=Not Defteri’ni aç" }),
    "Not Defteri’ni aç",
  );
});
test("Dikte ve sesli düzeltmeler", () => {
  assert.equal(
    dictate("Ankara bugün", "Ankara yerine İzmir yaz.", base),
    "İzmir bugün",
  );
  assert.equal(dictate("İzmir bugün", "Son kelimeyi sil!", base), "İzmir");
  assert.equal(dictate("", "yarın", { ...base, mode: "prose" }), "yarın.");
  assert.equal(
    dictate("", "a alt çizgi b eşittir 3 noktalı virgül.", {
      ...base,
      mode: "code",
    }),
    "a_b = 3;",
  );
});
test("Yavaş konuşmada eşik uyarlanır ve sayı gösterimi ayrılır", () => {
  assert(pauseFrames(600, 16) > pauseFrames(600, 0));
  assert(pauseFrames(600, 400) <= 50);
  assert.equal(
    readableNumbers("05321234567 17.12.2026"),
    "0532 123 45 67 17 / 12 / 2026",
  );
});
