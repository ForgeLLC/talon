import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceMark, templateMark } from "../src/providerIdentity.ts";
import { catalog } from "../src/speech.ts";
import { presets } from "../src/profile.ts";
test("Sağlayıcı simgesi protokolden ve profil adından bağımsızdır", () => {
  assert.deepEqual(
    presets.map((p) => serviceMark(p.url)),
    ["ollama", "lmstudio", "openai", "anthropic", "gemini", ""],
  );
  assert.equal(serviceMark("https://api.groq.com/openai/v1"), "groq");
  for (const endpoint of [
    "https://api.openai.com.invalid/",
    "http://api.openai.com/v1",
    "https://api.openai.com@evil.invalid",
    "https://openai.invalid:11434",
    "http://localhost:8000",
    "bad",
  ])
    assert.equal(serviceMark(endpoint), "");
});
test("Özel sunucu dışındaki ses şablonlarının simge karşılığı vardır", () => {
  for (const [label, , , url] of catalog)
    assert.equal(
      Boolean(templateMark(label, url)),
      label !== "Özel ses sunucusu",
      label,
    );
});
