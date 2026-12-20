import { test } from "node:test";
import assert from "node:assert/strict";
import {
  revised,
  needsVoiceConfirmation,
  forbidden,
  planSpeech,
  literal,
} from "../src/strategy.ts";
test("Dikteyi eylemden ayır, alıcıyı tümüyle değiştir", () => {
  assert.equal(literal("tırnak içinde sil ve gönder yaz"), "sil ve gönder");
  assert.equal(
    revised("Kime: Ahmet Can, pardon Deniz’e yaz"),
    "Kime: Deniz’e yaz",
  );
  assert.equal(
    revised("Mektubu Ece’ye yok Ayşe Yılmaz’a gönder"),
    "Mektubu Ayşe Yılmaz’a gönder",
  );
});
test("Riskli sesli emir için onay ve olumsuzluğu koruma", () => {
  for (const phrase of [
    "sil",
    "belgeyi gönder",
    "Bunu paylaş!",
    "satın al",
    "Gönder.",
  ])
    assert.ok(needsVoiceConfirmation(phrase), phrase);
  for (const phrase of [
    "asla sil",
    "yapılmasın",
    "gönderme",
    "istemem",
    "Vazgeç",
    "kapatmayın",
  ])
    assert.ok(forbidden(phrase), phrase);
  assert.equal(needsVoiceConfirmation("gönderme"), false);
  assert.deepEqual(
    planSpeech(
      "önce aşağı kaydır ardından başa dön son olarak yakınlaştır ama silme ve paylaşma",
    ).steps,
    ["aşağı kaydır", "başa dön", "yakınlaştır"],
  );
  assert.equal(
    planSpeech("önce başa dön ardından sil ama gönderme").blocked,
    true,
  );
});
