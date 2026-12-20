import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";

test("Yerel kalem ve not ayrı katmanda kalır, DPI ile ölçeklenir ve temizlenir", async () => {
  const bundle = async (file) =>
    (
      await build({
        entryPoints: [file],
        bundle: true,
        format: "iife",
        globalName: "Helpers",
        write: false,
        jsx: "automatic",
        loader: { ".svg": "text" },
        define: { "process.env.NODE_ENV": '"production"' },
      })
    ).outputFiles[0].text;
  const ui = await bundle("src/pointerCommands.ts"),
    overlay = await bundle("src/pointer.ts");
  const html = await readFile("pointer.html", "utf8");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    await p.addScriptTag({ content: ui });
    await p.evaluate(() => {
      window.__TAURI_INTERNALS__ = {
        invoke: async (name, args) => {
          if (name === "preferences") return {};
          if (name === "layout") return;
          if (name === "inspect_frame") {
            const c = document.createElement("canvas");
            c.width = 400;
            c.height = 200;
            return [c.toDataURL("image/jpeg").split(",")[1], "", 13];
          }
          if (name === "annotate") {
            window.result = args;
            return;
          }
          throw Error(name);
        },
      };
    });
    for (const tool of ["Kalem", "Yazı"]) {
      await p.evaluate(() => {
        window.result = null;
        window.pending = Helpers.pointerCommand("hedef seç").catch(String);
      });
      await p.getByRole("button", { name: tool, exact: true }).click();
      if (tool === "Yazı")
        await p.getByLabel("Ekran notu").fill("Ürün <b>adı</b>");
      const c = p.locator("canvas").first();
      const original = await c.evaluate((c) => c.toDataURL());
      await c.scrollIntoViewIfNeeded();
      const { x, y, width, height } = await c.boundingBox();
      await p.mouse.move(x + width * 0.25, y + height * 0.25);
      await p.mouse.down();
      await p.mouse.move(x + width * 0.75, y + height * 0.75, { steps: 12 });
      await p.mouse.up();
      assert.equal(await c.evaluate((c) => c.toDataURL()), original);
      assert.equal(
        await p.getByText("Düğmeyi doğrula ve onay iste").count(),
        0,
      );
      await p.getByText("Yalnız ekranda göster").click();
      assert.match(
        await p.evaluate(() => window.pending),
        /^Hedef ekranda gösterildi/,
      );
      const value = await p.evaluate(() => window.result);
      assert.equal(value.ticket, 13);
      assert.equal(value.kind, tool === "Kalem" ? "pen" : "text");
      assert.ok(Math.abs(value.points[0] - 0.25) < 0.01);
      if (tool === "Kalem") assert.ok(value.points.length > 8);
      else assert.equal(value.label, "Ürün <b>adı</b>");
      for (const dpi of [1, 1.5, 2]) {
        const panel = await browser.newPage({
          deviceScaleFactor: dpi,
          viewport: { width: 640, height: 360 },
        });
        await panel.setContent(html.replace(/<script[^>]*><\/script>/, ""));
        await panel.evaluate(() => {
          window.__TAURI_INTERNALS__ = { invoke: async () => {} };
        });
        await panel.addScriptTag({ content: overlay });
        const result = await panel.evaluate((value) => {
          window.dispatchEvent(new CustomEvent("drawing", { detail: value }));
          const c = document.querySelector("#marks");
          const x = Math.round(c.width * value.points[0]),
            y = Math.round(c.height * value.points[1]);
          const visible = c
            .getContext("2d")
            .getImageData(x, y, 12, 12)
            .data.some((v) => v !== 0);
          const width = c.width;
          window.dispatchEvent(new Event("clearDrawing"));
          return [
            width,
            visible,
            c.width,
            document.querySelectorAll("span b").length,
          ];
        }, value);
        assert.deepEqual(result, [640 * dpi, true, 1, 0]);
        await panel.close();
      }
    }
  } finally {
    await browser.close();
  }
});
