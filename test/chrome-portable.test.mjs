import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import {
  cancelChrome,
  chromeTool,
  isTransfer,
  startTransfer,
} from "../portable/desktop/chrome.mjs";

const origin = "chrome-extension://pfodpphkhfalmibdlndgldfcmjikijpn";
const token = "f".repeat(32);
const send = (port, action = "offer", binding = token, options = {}) =>
  fetch("http://127.0.0.1:" + port + "/talon/v1/" + action + "/" + binding, {
    method: "POST",
    headers: { Origin: origin },
    signal: AbortSignal.timeout(2000),
    ...options,
  });

test("Chrome transfer accepts only a single claim from the bound extension", async (t) => {
  t.after(cancelChrome);
  const { signal } = new AbortController();
  const { port, code } = await startTransfer(signal, 0);
  assert.match(code, /^\d{6}$/);
  await assert.rejects(startTransfer(signal, 0), /chromeBusy/);
  for (const reply of [
    await send(port, "claim"),
    await send(port, "run"),
    await send(port, "offer", "a"),
    await send(port, "offer", token, { method: "GET" }),
    await send(port, "offer", token, {
      headers: { Origin: "https://example.org" },
    }),
    await send(port, "offer", token, { body: "test" }),
  ])
    assert.equal(reply.status, 403);
  assert.equal(await (await send(port)).text(), "offer " + code);
  assert.equal((await send(port, "claim", "a".repeat(32))).status, 403);
  assert.equal(await (await send(port, "claim")).text(), "claim " + code);
  await assert.rejects(send(port, "claim"));
});
test("Chrome pairing is cancelled explicitly, on abort and on expiration", async (t) => {
  t.after(cancelChrome);
  const controller = new AbortController();
  const first = await startTransfer(controller.signal, 0);
  controller.abort();
  await assert.rejects(send(first.port));
  const signal = new AbortController().signal;
  const second = await startTransfer(signal, 0);
  cancelChrome();
  await assert.rejects(send(second.port));
  const third = await startTransfer(signal, 0, 20);
  await delay(60);
  await assert.rejects(send(third.port));
});
test("Chrome pairing accepts exact voice instructions with preview and consent", async () => {
  const text = "Önce indir, sonra aç, ama paylaşma.";
  assert.ok(isTransfer(text));
  assert.ok(isTransfer("Download then open without sharing"));
  assert.ok(!isTransfer("İndirme, sonra aç, ama paylaşma"));
  assert.ok(!isTransfer(text + " Sil"));
  const opts = {
    signal: new AbortController().signal,
    choose: (tr, en) => en,
    confirm: () => {
      throw Error("denied");
    },
  };
  assert.match(
    await chromeTool({ type: "local", text, preview: true }, opts),
    /separate review/,
  );
  await assert.rejects(chromeTool({ type: "local", text }, opts), /denied/);
});
