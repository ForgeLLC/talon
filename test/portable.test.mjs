import { gridPage } from "../portable/desktop/grid.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const result = await build({
  entryPoints: ["portable/desktop/shared.ts"],
  bundle: true,
  platform: "node",
  write: false,
  format: "esm",
});
const { parseSteps, ipc } = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].contents).toString("base64")
);
test("Portable commands respect locale, order and action limits", () => {
  assert.deepEqual(
    parseSteps("Önce sistem sonra hesap makinesini aç."),
    parseSteps("First system then open calculator"),
  );
  assert.deepEqual(parseSteps("Document, wait 250 ms"), [
    { action: "document" },
    { action: "wait", ms: 250 },
  ]);
  assert.deepEqual(parseSteps("ızgara 1 5"), [
    { action: "grid", digits: "15" },
  ]);
  assert.throws(() => parseSteps("grid 1234"));
  assert.deepEqual(parseSteps("Ekranda ne yazıyor?"), [{ action: "localOCR" }]);
  assert.deepEqual(
    parseSteps("Pencereleri listele sonra Bluetooth ayarlarını aç"),
    parseSteps("List windows then open bluetooth settings"),
  );
  for (const text of [
    "Bluetooth ayarlarını açma",
    "shell",
    "open calculator, calculator, editor",
    "30001 ms bekle",
    "hesap makinesini açma",
    "sil",
    "wait 0 ms",
  ])
    assert.throws(() => parseSteps(text));
});
test("Portable IPC rejects extra data and insecure remote URLs", () => {
  const chat = {
    type: "chat",
    target: {
      name: "Local",
      protocol: "compatible",
      model: "demo",
      url: "http://127.0.0.1:11434/v1",
    },
    key: "",
    text: "hello",
  };
  assert.ok(ipc.safeParse(chat).success);
  assert.ok(
    !ipc.safeParse({
      ...chat,
      target: { ...chat.target, url: "http://example.org/v1" },
    }).success,
  );
  assert.ok(
    !ipc.safeParse({ type: "ocr", target: "https://example.org" }).success,
  );
  assert.ok(!ipc.safeParse({ type: "audio", lang: "en", wav: "!" }).success);
});

test("Portable desktop accepts only reviewed single-line actions", () => {
  const type = { type: "desktop", action: "type", text: "Çağrı 42" };
  assert.ok(ipc.safeParse(type).success);
  for (const text of ["x\ny", "x\ty", "x".repeat(129)])
    assert.equal(ipc.safeParse({ ...type, text }).success, false);
  assert.equal(ipc.safeParse({ ...type, action: "shell" }).success, false);
  assert.equal(
    ipc.safeParse({ type: "browser", action: "execute", text: "x" }).success,
    false,
  );
  assert.equal(
    ipc.safeParse({ type: "export", text: "x", path: "x" }).success,
    false,
  );
  assert.ok(ipc.safeParse({ type: "ocr", display: -1 }).success);
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("Saved queue resumes at the checkpoint and refuses uncertain replay", async () => {
  const home = await mkdtemp(join(tmpdir(), "talon-queue-"));
  try {
    const buildResult = await build({
      entryPoints: ["portable/desktop/queue.mjs"],
      bundle: true,
      platform: "node",
      write: false,
      format: "esm",
    });
    const { queue } = await import(
      "data:text/javascript;base64," +
        Buffer.from(buildResult.outputFiles[0].contents).toString("base64")
    );
    const { signal } = new AbortController();
    const call = (request, run) => queue(home, request, run, signal);
    const { items } = JSON.parse(
      await call({ action: "add", text: "system, calculator" }),
    );
    const request = { action: "run", id: items[0].id };
    await assert.rejects(
      call(request, async (_, at, save) => {
        assert.equal(at, 0);
        await save(1, false);
        throw Error("stopped");
      }),
      /stopped/,
    );
    await assert.rejects(
      call(request, async (_, at, save) => {
        assert.equal(at, 1);
        await save(1, true);
        throw Error("crash");
      }),
      /crash/,
    );
    await assert.rejects(
      call(request, () => assert.fail()),
      /uncertain/,
    );
    assert.deepEqual(
      JSON.parse(await call({ ...request, action: "remove" })).items,
      [],
    );
    await assert.rejects(call({ action: "add", text: "shell" }), /commands/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("Numbered grid bounds nesting and rejects markup", () => {
  assert.equal(gridPage("15").match(/<span>/g).length, 9);
  assert.throws(() => gridPage("<b>"));
  assert.throws(() => gridPage("1111"));
});

test("Bar stays inside offset and small work areas, with constrained focus requests", async () => {
  const built = await build({
    entryPoints: ["portable/desktop/bar.ts"],
    bundle: true,
    platform: "node",
    write: false,
    format: "esm",
  });
  const { position } = await import(
    "data:text/javascript;base64," +
      Buffer.from(built.outputFiles[0].contents).toString("base64")
  );
  const size = { width: 820, height: 720 };
  assert.deepEqual(
    position({ x: -1200, y: -88, width: 900, height: 800 }, size, 1, 250),
    { x: -1120, y: -8, ...size },
  );
  assert.deepEqual(
    position({ x: 0, y: 5, width: 700, height: 500 }, size, 0, 18),
    { x: 0, y: 5, width: 700, height: 500 },
  );
  assert.equal(
    ipc.safeParse({ type: "bar", action: "focus", minutes: 25 }).success,
    true,
  );
  assert.equal(
    ipc.safeParse({ type: "bar", action: "focus", minutes: 1440 }).success,
    false,
  );
});
