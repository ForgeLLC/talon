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
test("Single use extension import requires correct origin and pairing and expires on cancellation", async (t) => {
  const { mkdtemp, rm } = await import("node:fs/promises"),
    { tmpdir } = await import("node:os"),
    { join } = await import("node:path"),
    { pathToFileURL } = await import("node:url"),
    { createHash } = await import("node:crypto");
  const home = await mkdtemp(join(tmpdir(), "talon-tab-")),
    outfile = join(home, "report.cjs");
  t.after(() => rm(home, { recursive: true, force: true }));
  await build({
    entryPoints: ["portable/desktop/browser-report.mjs"],
    platform: "node",
    format: "cjs",
    bundle: true,
    outfile,
  });
  const { openReport, stopReport, receiveReport } = (
    await import(pathToFileURL(outfile).href)
  ).default;
  t.after(stopReport);
  const controller = new AbortController(),
    { code, port } = await openReport(controller.signal, 0);
  const request = (
    path,
    body,
    origin = "chrome-extension://pfodpphkhfalmibdlndgldfcmjikijpn",
  ) =>
    fetch("http://127.0.0.1:" + port + "/talon/v1/" + path, {
      method: "POST",
      headers: { Origin: origin },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await request("check", undefined, "https://example.com")).status,
    403,
  );
  assert.equal(
    await (await request("check")).text(),
    createHash("sha256").update(code).digest("hex"),
  );
  const packet = {
    origin: "https://example.com",
    meeting: { mic: "Sessiz", controls: ["Mute"] },
  };
  assert.equal(
    (await request("report", { code: "invalid", packet })).status,
    403,
  );
  assert.equal(
    (
      await request("report", {
        code,
        packet: { origin: "file:///a", fields: [] },
      })
    ).status,
    400,
  );
  assert.throws(receiveReport);
  assert.equal(await (await request("report", { code, packet })).text(), "ok");
  assert.deepEqual(JSON.parse(receiveReport()), packet);
  assert.throws(receiveReport);
  await openReport(controller.signal, 0);
  controller.abort();
  assert.throws(receiveReport);
});
test("Meeting watch stops on cancellation without further reads", async () => {
  const controller = new AbortController();
  let reads = 0,
    approvals = 0;
  await assert.rejects(
    pageTool(
      { action: "watchMeeting" },
      {
        signal: controller.signal,
        choose: (_, en) => en,
        confirm: async () => {
          approvals++;
        },
        alive: () => true,
        fail: (reason) => {
          throw Error(reason);
        },
        wc: {
          getURL: () => "https://example.com/",
          isDestroyed: () => false,
          isLoadingMainFrame: () => false,
          executeJavaScriptInIsolatedWorld: async () => {
            reads++;
            setTimeout(() => controller.abort(), 1);
            return { mic: "Sessiz", controls: [] };
          },
        },
      },
    ),
    { name: "AbortError" },
  );
  assert.equal(approvals, 1);
  assert.equal(reads, 1);
});
test("Research links are bounded, reviewed one at a time and reject redirects or unverified responses", async () => {
  const { researchURL, researchSources, sourceRequestAllowed, sourceVerified } =
    await import(
      "data:text/javascript;base64," +
        Buffer.from(bundle.outputFiles[0].contents).toString("base64")
    );
  const url = "https://example.com/page#one";
  assert.deepEqual(
    researchSources(
      "[Page](" + url + ") " + url + ". https://example.org/story_(x)",
    ),
    [url, "https://example.org/story_(x)"],
  );
  assert.equal(
    researchSources(Array.from({ length: 20 }, (_, i) => url + i).join(" "))
      .length,
    12,
  );
  for (const bad of [
    "http://example.com",
    "https://user@example.com",
    "https://127.0.0.1/",
    "https://0x7f000001",
    "https://private.local",
    "https://localhost",
    "https://example.com:8080",
    "https://example.com/\u202Efoo",
  ])
    assert.equal(researchURL(bad), undefined);
  assert.equal(
    sourceRequestAllowed(url, "https://example.com/page", true),
    true,
  );
  assert.equal(
    sourceRequestAllowed(url, "https://example.com/other", true),
    false,
  );
  assert.equal(
    sourceRequestAllowed(url, "https://example.com/style", false),
    true,
  );
  assert.equal(
    sourceRequestAllowed(url, "https://other.org/style", false),
    false,
  );
  assert.equal(sourceVerified(url, url, 200), true);
  assert.equal(sourceVerified(url, url, 404), false);
  assert.equal(sourceVerified(url, url, 204), false);
  assert.equal(sourceVerified(url, url + "changed", 200), false);
});
