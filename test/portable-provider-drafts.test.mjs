import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
const target = {
  name: "Example",
  url: "https://example.org/v1",
  protocol: "compatible",
  model: "demo",
};
const context = async (t) => {
  const home = await mkdtemp(join(tmpdir(), "talon-provider-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const outfile = join(home, "index.mjs");
  await build({
    entryPoints: ["portable/desktop/provider-runtime.mjs"],
    platform: "node",
    format: "esm",
    bundle: true,
    outfile,
  });
  const mod = await import(pathToFileURL(outfile).href);
  const ctx = {
    home,
    signal: new AbortController().signal,
    studio: {
      routes: { tts: "A", plan: "A" },
      profiles: [{ label: "A", target }],
      speaker: "test",
    },
    choose: (_, en) => en,
    confirm: async () => {},
    safeStorage: {
      getSelectedStorageBackend: () => "kwallet",
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(s.split("").reverse().join("")),
      decryptString: (b) => b.toString().split("").reverse().join(""),
    },
  };
  const call = (action, options = {}, post) =>
    mod.provider(
      {
        type: "provider",
        action,
        ...(action === "speak" ? {} : { target }),
        ...options,
      },
      ctx,
      post,
    );
  return { ...mod, ctx, call };
};
const setup = async (t) => {
  const mod = await context(t);
  return {
    ...mod,
    ask: (action, options = {}) =>
      mod.provider({ type: "provider", action, ...options }, mod.ctx),
  };
};
const text = "private message";
test("Encrypted offline drafts only send after review with original credentials", async (t) => {
  const { ctx, call, ask, beforeProviderDispatch } = await setup(t);
  await call("store", { key: "original" });
  ctx.studio.offline = true;
  await assert.rejects(call("enqueue", { key: "other", text }), /credential/);
  const list = await call("enqueue", { key: "original", text });
  const [{ id }] = JSON.parse(list);
  assert.ok(!list.includes(text));
  assert.doesNotMatch(
    await readFile(join(ctx.home, "drafts.enc"), "utf8"),
    /private message|original/,
  );
  assert.equal(await ask("openDraft", { id }), text);
  await assert.rejects(ask("sendDraft", { id }), /offline/);
  ctx.studio.offline = false;
  await call("store", { key: "newkey" });
  await assert.rejects(ask("sendDraft", { id }), /credential/);
  await call("store", { key: "original" });
  ctx.run = async () => {
    throw Error("cancelled");
  };
  await assert.rejects(ask("sendDraft", { id }), /cancelled/);
  assert.equal(JSON.parse(await ask("drafts"))[0].pending, false);
  ctx.run = async (req) => {
    assert.equal(req.key, "original");
    assert.equal(req.text, text);
    await beforeProviderDispatch(req);
    return "answer";
  };
  assert.equal(await ask("sendDraft", { id }), "answer");
  assert.equal(await ask("drafts"), "[]");
});
test("Interrupted dispatch is never replayed", async (t) => {
  const { ctx, call, ask, beforeProviderDispatch } = await setup(t);
  const [{ id }] = JSON.parse(await call("enqueue", { key: "", text }));
  ctx.run = async (req) => {
    await beforeProviderDispatch(req);
    throw Error("connection");
  };
  await assert.rejects(ask("sendDraft", { id }), /connection/);
  await assert.rejects(ask("sendDraft", { id }), /uncertain/);
  assert.equal(await ask("deleteDraft", { id }), "[]");
  ctx.safeStorage.isEncryptionAvailable = () => false;
  await assert.rejects(call("enqueue", { key: "", text }), /vault/);
});
test("Only a previously approved fallback may receive the failed chat once", async (t) => {
  const { ctx, ask, rememberFailure, routeProvider } = await setup(t);
  const secondary = { ...target, url: "https://secondary.example.org/v1" };
  ctx.studio.profiles.push({ label: "B", target: secondary });
  ctx.studio.routes.fallback = "B";
  ctx.studio.routes.chat = "A";
  let calls = 0;
  ctx.run = async (req) => {
    calls++;
    const routed = await routeProvider(req, ctx);
    assert.deepEqual(routed.target, secondary);
    assert.equal(routed.key, "");
    return "done";
  };
  const primary = { type: "chat", key: "primary", text, target };
  rememberFailure({ ...primary, type: "plan" }, ctx);
  await assert.rejects(ask("fallback", { text }), /stale/);
  rememberFailure(primary, ctx);
  await assert.rejects(ask("fallback", { text: text + "!" }), /stale/);
  rememberFailure(primary, ctx);
  assert.equal(calls, 0);
  assert.equal(await ask("fallback", { text }), "done");
  await assert.rejects(ask("fallback", { text }), /stale/);
  assert.equal(calls, 1);
});
