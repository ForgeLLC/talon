import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { address, pageTool } from "../portable/desktop/browser-page.mjs";
const bundle = await build({
  entryPoints: ["portable/desktop/browser.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { browserRequest } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const req = {
  type: "browser",
  action: "fill",
  text: "",
  label: "City",
  value: "İzmir",
};
test("Browser requests constrain origin, operations, input sizes and target IDs", () => {
  for (const url of [
    "http://example.invalid",
    "https://user@example.invalid",
    "data:text/plain,a",
    "javascript:alert(1)",
    "file:///test",
  ])
    assert.equal(address(url), null);
  assert.equal(address("https://example.invalid"), "https://example.invalid/");
  assert.ok(browserRequest.safeParse(req).success);
  for (const change of [
    { action: "eval" },
    { code: "payload" },
    { value: "x".repeat(501) },
    { id: "stale" },
    { date: "2026-02-30" },
    { column: 51 },
  ])
    assert.equal(
      browserRequest.safeParse({ ...req, ...change }).success,
      false,
    );
});
test("User refusal, stale page, and focus change prevent a second call", async () => {
  for (const reason of ["refuse", "change", "focus", "abort"]) {
    let count = 0,
      url = "https://example.invalid/",
      alive = true;
    const controller = new AbortController();
    const wc = {
      getURL: () => url,
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      executeJavaScriptInIsolatedWorld: async (world) => {
        assert.equal(world, 1001);
        count++;
        return { token: "test" };
      },
    };
    await assert.rejects(
      pageTool(req, {
        wc,
        signal: controller.signal,
        choose: (_, en) => en,
        fail: (key) => {
          throw Error(key);
        },
        alive: () => alive,
        confirm: async (msg) => {
          assert.ok(msg.includes(url) && msg.includes("İzmir"));
          if (reason === "refuse") throw Error("declined");
          if (reason === "change") url += "other";
          if (reason === "focus") alive = false;
          if (reason === "abort") controller.abort();
        },
      }),
    );
    assert.equal(count, 1);
  }
});
import {
  windowSource,
  allowCamera,
  lockedWindow,
  clearDevice,
  deviceTool,
} from "../portable/desktop/browser-device.mjs";
test("Camera grant is single use and locked windows never fall back to a screen", async (t) => {
  t.after(clearDevice);
  const source = {
    name: "Document",
    id: "window:2",
    thumbnail: { isEmpty: () => false, toJPEG: () => Buffer.from("image") },
  };
  const ctx = {
    signal: new AbortController().signal,
    win: { webContents: {} },
    choose: (_, en) => en,
    confirm: async () => {},
    fail: (key) => {
      throw Error(key);
    },
    desktopCapturer: {
      getSources: async (opts) => {
        assert.deepEqual(opts.types, ["window"]);
        return [source];
      },
    },
  };
  const call = (action, id) => deviceTool({ action, id }, ctx);
  assert.equal(allowCamera(ctx.win.webContents), false);
  await call("camera");
  assert.equal(allowCamera(ctx.win.webContents), true);
  assert.equal(allowCamera(ctx.win.webContents), false);
  const [{ id }] = JSON.parse(await call("list"));
  await assert.rejects(call("lock", id), /screen/);
  await call("preview", id);
  await call("lock", id);
  const lockedTarget = lockedWindow();
  assert.equal(await windowSource({ ...ctx, lockedTarget }), source);
  source.name = "Other document";
  await assert.rejects(windowSource({ ...ctx, lockedTarget }), /screen/);
  await call("unlock");
  assert.equal(lockedWindow(), undefined);
});
