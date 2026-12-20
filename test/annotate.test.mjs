import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { build } from "esbuild";

const screen = new EventEmitter();
const display = {
  id: -2,
  bounds: { x: -1200, y: 0, width: 1200, height: 800 },
};
screen.getAllDisplays = () => [display];
screen.getDisplayMatching = () => display;
let layer;
class Layer extends EventEmitter {
  constructor(options) {
    super();
    layer = this;
    this.options = options;
    this.webContents = new EventEmitter();
    this.webContents.setWindowOpenHandler = () => {};
  }
  loadURL(url) {
    this.url = url;
  }
  show() {
    this.visible = true;
  }
  focus() {}
  blur() {
    this.emit("blur");
  }
  setIgnoreMouseEvents(ignore) {
    this.ignore = ignore;
  }
  setFocusable(focus) {
    this.focusable = focus;
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
  title(name) {
    this.emit("page-title-updated", { preventDefault() {} }, name);
  }
}
globalThis.talonAnnotationTest = { screen, BrowserWindow: Layer };
const built = await build({
  entryPoints: ["portable/desktop/annotate.mjs"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  minify: true,
  plugins: [
    {
      name: "overlay",
      setup(builder) {
        builder.onResolve({ filter: /^electron$/ }, () => ({
          path: "electron",
          namespace: "test",
        }));
        builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents:
            "export const {screen,BrowserWindow}=globalThis.talonAnnotationTest",
        }));
      },
    },
  ],
});
const { annotate, clearAnnotation } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].contents).toString("base64")
);
const options = {
  win: new EventEmitter(),
  signal: new AbortController().signal,
  choose: (_, b) => b,
  fail: (key) => {
    throw Error(key);
  },
};
const request = {
  mode: "label",
  display: -2,
  text: "<script>alert(1)</script>",
};
test("Temporary overlay validates the display, escapes labels and passes clicks through after drawing", async () => {
  await assert.rejects(
    annotate({ ...request, display: 123 }, options),
    /screen/,
  );
  const drawing = annotate(request, options);
  try {
    await Promise.resolve();
    assert.equal(layer.options.x, -1200);
    assert.equal(layer.options.webPreferences.sandbox, true);
    assert.equal(layer.visible, true);
    assert.ok(!decodeURIComponent(layer.url).includes(request.text));
    layer.title("done");
    assert.match(await drawing, /pass through/);
    assert.equal(layer.ignore, true);
    screen.emit("display-metrics-changed");
    assert.equal(layer.destroyed, true);
    assert.equal(screen.listenerCount("display-removed"), 0);
  } finally {
    clearAnnotation();
  }
});
test("Abort, Escape and focus change close the overlay", async () => {
  for (const cause of ["escape", "abort", "blur"]) {
    const controller = new AbortController();
    const drawing = annotate(
      { ...request, mode: "pen" },
      { ...options, signal: controller.signal },
    );
    await Promise.resolve();
    if (cause === "abort") controller.abort();
    if (cause === "escape") layer.title("cancel");
    if (cause === "blur") layer.emit("blur");
    await drawing;
    assert.equal(layer.destroyed, true);
  }
});
test(
  "Optional Chromium pen, arrow and label interaction",
  { skip: !process.env.TALON_OVERLAY_CHROME },
  async () => {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    try {
      const page = await browser.newPage({ deviceScaleFactor: 1.5 });
      for (const mode of ["pen", "arrow", "label"]) {
        const drawing = annotate({ ...request, mode }, options);
        await page.goto(layer.url);
        await page.mouse.move(200, 200);
        await page.mouse.down();
        await page.mouse.move(450, 300, { steps: 8 });
        await page.mouse.up();
        assert.equal(await page.title(), "done");
        assert.ok(
          await page
            .locator("canvas")
            .evaluate((c) =>
              c
                .getContext("2d")
                .getImageData(0, 0, c.width, c.height)
                .data.some(Boolean),
            ),
        );
        clearAnnotation();
        await drawing;
      }
    } finally {
      clearAnnotation();
      await browser.close();
    }
  },
);
