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
  for (const text of [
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
