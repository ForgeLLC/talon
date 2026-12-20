import test from "node:test";
import assert from "node:assert/strict";
import {
  infer,
  isDoubleTap,
  wheelDirection,
  mapPoint,
  parseDrawing,
} from "../src/gestureMath.ts";
import { build } from "esbuild";
import { chromium } from "playwright-core";
test("İmleç örnekleri, tuşlar ve hareket çizgisi", () => {
  const p = (x, y, t, button = 0) => ({ x, y, t, button });
  assert.equal(infer([p(3, 0, 0), p(3, 1, 300)]).kind, "tap");
  assert.equal(infer([p(3, 0, 0, 2), p(3, 1, 300)]).kind, "secondary");
  assert.equal(infer([p(3, 0, 0), p(3, 1, 700)]).kind, "hold");
  assert.equal(infer([p(3, 0, 0), p(100, 1, 700)]).kind, "drag");
  assert.equal(
    infer([
      p(3, 0, 0),
      p(100, 1, 100),
      p(100, 90, 200),
      p(3, 80, 300),
      p(3, 0, 400),
    ]).kind,
    "circle",
  );
  assert.throws(() => infer([p(0, 0, 100), p(0, 0, 0)]));
});
test("Çizim sınırları ve kırpma dönüşümü", () => {
  const f = { width: 200, height: 100, left: 10, top: 25 };
  assert.deepEqual(mapPoint(f, 100, 50), [110.5 / 200, 75.5 / 100]);
  assert.throws(() => mapPoint(f, 190, 1));
  assert.throws(() => parseDrawing("ekrana ok çiz 200 15 30 20"));
  assert.deepEqual(parseDrawing("ekrana ok çiz 10 20 30 40"), {
    kind: "arrow",
    points: [0.1, 0.2, 0.3, 0.4],
  });
});
test("Hedef seçimi, onaylı karenin koordinatı ve görüntü paylaşmama", async () => {
  const script = await build({
    entryPoints: ["src/pointerCommands.ts"],
    bundle: true,
    format: "iife",
    globalName: "Helpers",
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(5000);
    await p.setContent("<main></main>");
    await p.addScriptTag({ content: script.outputFiles[0].text });
    await p.evaluate(() => {
      window.__TAURI_INTERNALS__ = {
        invoke: async (name, arg) => {
          if (name === "preferences") return {};
          if (name === "inspect_frame") {
            const c = document.createElement("canvas");
            c.width = 400;
            c.height = 200;
            return [c.toDataURL("image/jpeg").split(",")[1], "", 24];
          }
          if (name === "layout") return;
          if (name === "annotate") {
            window.result = arg;
            return;
          }
          throw Error(name);
        },
      };
      window.done = Helpers.pointerCommand("hedef seç").catch((e) => String(e));
    });
    await p.getByText("Yerel hedef seçimi").waitFor();
    assert.equal(await p.getByText("İnceledim, paylaş").isVisible(), false);
    await p.getByText("Klavye ile alan seç").click();
    await p.getByLabel("Sol", { exact: true }).fill("100");
    await p.getByText("Koordinatlara kırp").click();
    await p.locator("canvas").dblclick();
    await p.getByText("Çift tıklama · Yalnız önizleme").waitFor();
    await p.locator("canvas").dispatchEvent("wheel", { deltaY: -2 });
    await p.getByText("Yukarı kaydırma · Yalnız önizleme").waitFor();
    assert.equal(await p.evaluate(() => window.result), undefined);
    await p.locator("canvas").click();
    await p.getByText("Yalnız ekranda göster").click();
    assert.match(await p.evaluate(() => window.done), /paylaşılmadı/);
    const result = await p.evaluate(() => window.result);
    assert.equal(result.kind, "point");
    assert.equal(result.ticket, 24);
    assert.ok(Math.abs(result.points[0] - 0.45) < 0.01);
  } finally {
    await browser.close();
  }
});

test("Çift tıklama eşikleri ve iki eksende tekerlek", () => {
  const p = { x: 0, y: 0, t: 10, button: 0 };
  assert.ok(isDoubleTap(p, { ...p, t: 400 }));
  assert.equal(isDoubleTap(p, { ...p, t: 550 }), false);
  assert.equal(isDoubleTap(p, { ...p, x: 12 }), false);
  assert.equal(isDoubleTap(p, { ...p, button: 2 }), false);
  assert.deepEqual(
    [
      [1, 0],
      [-2, 0],
      [0, 1],
      [0, -1],
      [0, 0],
      [0, Infinity],
    ].map(([x, y]) => wheelDirection(x, y)),
    ["Sağa", "Sola", "Aşağı", "Yukarı", null, null],
  );
});
