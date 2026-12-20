import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize, samplesSchema, validateAudio } from "../src/benchUtils.ts";
test("Etiketli komutlar ses yolunu ve referansı doğrular", () => {
  const sample = {
    accent: "örnek",
    condition: "temiz",
    file: "test.wav",
    reference: "komut",
  };
  assert.ok(samplesSchema.safeParse([sample]).success);
  for (const file of ["../a.wav", "//host/test.wav", "bad.jpg", ""])
    assert.ok(!samplesSchema.safeParse([{ ...sample, file }]).success);
  assert.ok(!samplesSchema.safeParse([{ ...sample, reference: " " }]).success);
  assert.throws(() => validateAudio(new Uint8Array(9000)));
});
test("Aksan ve ortam bazında başarısızlar paydada kalır", () => {
  const sample = {
    words: 2,
    errors: 0,
    failed: false,
    ms: 50,
    accent: "a",
    condition: "temiz",
  };
  const results = summarize([
    sample,
    { ...sample, words: 3, errors: 3, failed: true },
    { ...sample, condition: "ofis" },
    { ...sample, accent: "b" },
  ]);
  assert.equal(results.length, 3);
  assert.equal(results[0].wer, 60);
  assert.equal(results[0].correct, 1);
  assert.equal(results[0].failed, 1);
});
