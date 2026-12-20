import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "talon-receipt-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const outfile = join(home, "module.mjs");
  await build({
    entryPoints: ["portable/desktop/receipts-store.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  const { receiptFetch, receipts } = await import(pathToFileURL(outfile).href);
  const studio = { history: true };
  const log = async (action = "list") =>
    JSON.parse(await receipts(home, { type: "receipts", action }));
  const send = (
    kind,
    fn = async () => new Response("response", { status: 200 }),
  ) => receiptFetch(home, studio, kind, fn);
  return {
    home,
    studio,
    log,
    send,
    file: join(home, "transfer-receipts.json"),
  };
}
test("Receipts contain host and HTTP status without port, path, query or content", async (t) => {
  const { log, send, file } = await fixture(t);
  const res = await send(
    "vision",
    async () => new Response("secret response", { status: 403 }),
  )("https://demo.invalid:8080/private/secret.png?token=hidden#x", {
    headers: { authorization: "secret header" },
    body: "secret body",
  });
  assert.equal(await res.text(), "secret response");
  const { items, missed } = await log();
  assert.equal(missed, false);
  assert.deepEqual(items, [
    { at: items[0].at, status: 403, host: "demo.invalid", kind: "vision" },
  ]);
  assert.doesNotMatch(
    await readFile(file, "utf8"),
    /secret|private|token|:8080|hidden|authorization/,
  );
});
test("History off does not create logs, old receipts remain readable until cleared", async (t) => {
  const { studio, send, log, home } = await fixture(t);
  studio.history = false;
  await send("speak")("https://voice.invalid");
  assert.deepEqual(await readdir(home), ["module.mjs"]);
  studio.history = true;
  await send("chat")(new URL("https://example.invalid/endpoint"));
  studio.history = false;
  await send("install")("https://download.invalid");
  assert.equal((await log()).items.length, 1);
  assert.deepEqual(await log("clear"), { items: [], missed: false });
  assert.deepEqual(await readdir(home), ["module.mjs"]);
});
test("No log before dispatch, network failure and mid-request abort produce distinct results", async (t) => {
  const { send, log } = await fixture(t);
  await assert.rejects(
    send("chat")("https://example.invalid", { signal: AbortSignal.abort() }),
  );
  assert.equal((await log()).items.length, 0);
  await assert.rejects(
    send("probe", async () => {
      throw Error("failed");
    })("https://example.invalid"),
  );
  await assert.rejects(
    send("speechService", async () => {
      throw new DOMException("stop", "AbortError");
    })(new Request("https://example.invalid/audio")),
  );
  assert.deepEqual(
    (await log()).items.map((r) => r.status),
    ["cancelled", "network"],
  );
});
test("Receipt retention is bounded during concurrent requests", async (t) => {
  const { send, log } = await fixture(t);
  await Promise.all(
    Array.from({ length: 103 }, (_, i) =>
      send("plan")("https://host" + i + ".invalid"),
    ),
  );
  const { items, missed } = await log();
  assert.equal(missed, false);
  assert.equal(items.length, 100);
  assert.equal(new Set(items.map((item) => item.host)).size, 100);
});
test("Receipt failure never retries or discards the provider result", async (t) => {
  const { send, log, file } = await fixture(t);
  await writeFile(file, "{");
  let calls = 0;
  const response = await send("probe", async () => {
    calls++;
    return new Response("ok");
  })("https://example.invalid");
  assert.equal(await response.text(), "ok");
  assert.equal(calls, 1);
  await assert.rejects(log(), /receipts/);
  assert.deepEqual((await log("clear")).items, []);
});
