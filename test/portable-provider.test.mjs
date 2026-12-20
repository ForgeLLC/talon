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
test("OS vault opt-in, rotation and deletion are bound to the exact endpoint and model", async (t) => {
  const { call, ctx, routeProvider } = await context(t);
  await call("store", { key: "mock-key" });
  const file = (await readdir(ctx.home)).find((f) => f.endsWith(".secret"));
  assert.ok(
    !(await readFile(join(ctx.home, file), "utf8")).includes("mock-key"),
  );
  await call("store", { key: "rotated" });
  const draft = {
    type: "plan",
    target: { ...target, url: "https://example.net/v1" },
    key: "do-not-forward",
  };
  assert.equal((await routeProvider(draft, ctx)).key, "rotated");
  await call("remove");
  assert.equal((await routeProvider(draft, ctx)).key, "");
  ctx.safeStorage.isEncryptionAvailable = () => false;
  await assert.rejects(call("store", { key: "abc" }), /vault/);
});
test("Estimated monthly cap reserves attempts before dispatch", async (t) => {
  const { ctx, call } = await context(t);
  ctx.studio.profiles[0].price = { perCall: 0.1, limit: 0.2 };
  await call("store", { key: "demo" });
  let calls = 0;
  const post = async (url, options) => {
    calls++;
    assert.equal(url.href, target.url + "/chat/completions");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, "Bearer demo");
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
    );
  };
  await call("probe", {}, post);
  await call("probe", {}, post);
  await assert.rejects(call("probe", {}, post), /budget/);
  assert.equal(calls, 2);
  const data = JSON.parse(await call("inspect"));
  assert.equal(data.spent, 0.2);
  assert.equal(data.attempts, 2);
});
test("Voice route requires consent, validates audio and honors offline mode", async (t) => {
  const { ctx, call } = await context(t);
  await call("store", { key: "demo" });
  let hit = 0;
  const send = async (url, options) => {
    hit++;
    assert.equal(url.href, target.url + "/audio/speech");
    assert.equal(JSON.parse(options.body).input, "Merhaba");
    return new Response("ID3 test");
  };
  const text = "Merhaba";
  const result = await call("speak", { text }, send);
  assert.equal(Buffer.from(result, "base64").toString(), "ID3 test");
  await assert.rejects(
    call("speak", { text }, async () => new Response("no audio")),
    /audio/,
  );
  ctx.confirm = async () => {
    throw Error("cancelled");
  };
  await assert.rejects(call("speak", { text }, send), /cancelled/);
  ctx.studio.offline = true;
  await assert.rejects(call("speak", { text }, send), /offline/);
  assert.equal(hit, 1);
});
test("Probe differentiates invalid credentials, quota, endpoint, DNS and TLS", async (t) => {
  const { call } = await context(t);
  await call("store", { key: "fake" });
  for (const [status, error] of [
    [401, /auth/],
    [429, /quota/],
    [404, /endpoint/],
  ])
    await assert.rejects(
      call("probe", {}, async () => new Response("", { status })),
      error,
    );
  for (const [code, error] of [
    ["ENOTFOUND", /dns/],
    ["CERT_HAS_EXPIRED", /tls/],
  ])
    await assert.rejects(
      call("probe", {}, async () => {
        throw Error("mock", { cause: { code } });
      }),
      error,
    );
});
