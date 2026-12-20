import { test } from "node:test";
import assert from "node:assert/strict";
import { distance, phrases } from "../src/benchUtils.ts";
import { narrate } from "../runtime/narrate.ts";
test("Türkçe normalleştirme ve ekleme, silme, değiştirme", () => {
  assert.equal(new Set(phrases).size, 10);
  assert.equal(distance("İZMİR’e git!", "izmire git").errors, 0);
  for (const text of ["dosyayı şimdi aç", "aç", "dosyayı sil"])
    assert.deepEqual(distance("dosyayı aç", text), { errors: 1, words: 2 });
  assert.equal(distance("sadece", "").errors, 1);
});
test("TTS yanıtı ses olmalı, yönlendirme ve açık HTTP kabul edilmez", async () => {
  const input = {
    profile: {
      name: "Test",
      protocol: "tts-compatible",
      model: "tts",
      url: "https://example.org/speech",
    },
    request: { mode: "tts", voice: "tr", text: "Deneme" },
    key: "test",
  };
  await assert.rejects(narrate(input, async () => Response.json({})));
  const r = await narrate(input, async (url, opts) => {
    assert.equal(opts.redirect, "error");
    assert.equal(JSON.parse(opts.body).input, "Deneme");
    return new Response("RIFF1234WAVE");
  });
  assert.ok(r.audio);
  await assert.rejects(
    narrate(
      {
        ...input,
        profile: { ...input.profile, url: "http://example.org/speech" },
      },
      async () => new Response("RIFF1234WAVE"),
    ),
  );
});
