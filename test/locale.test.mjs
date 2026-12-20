import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

test("English labels, language switching and unchanged unknown values", async () => {
  const bundle = await build({
    entryPoints: ["src/locale.ts"],
    bundle: true,
    format: "esm",
    write: false,
  });
  const { ui, setLanguage } = await import("data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
  globalThis.document = { documentElement: { lang: "tr" } };
  try {
    assert.equal(ui("Ayarlar"), "Ayarlar");
    setLanguage("en");
    assert.equal(document.documentElement.lang, "en");
    assert.equal(ui("  Modeller "), "  Models ");
    assert.equal(ui("Sesi metne çevir"), "Speech to text");
    assert.equal(ui("Duyulan işlemi doğrula"), "Review voice command");
    assert.equal(ui("Özel   içerik"), "Özel   içerik");
    assert.equal(ui("constructor"), "constructor");
    setLanguage("tr");
    assert.equal(ui("Sesi metne çevir"), "Sesi metne çevir");
    setLanguage("system");
    assert.equal(document.documentElement.lang, navigator.language.startsWith("tr") ? "tr" : "en");
  } finally {
    delete globalThis.document;
  }
});
