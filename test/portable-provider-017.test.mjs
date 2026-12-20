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
const wav = Buffer.alloc(364);
wav.write("RIFF");
wav.write("WAVEfmt ", 8);
wav.write("data", 36);
for (const [position, value] of [
  [4, 356],
  [16, 16],
  [24, 16000],
  [28, 32000],
  [40, 320],
])
  wav.writeUInt32LE(value, position);
for (const [position, value] of [
  [20, 1],
  [22, 1],
  [32, 2],
  [34, 16],
])
  wav.writeUInt16LE(value, position);

import { fit } from "../portable/desktop/residency.mjs";
test("OAuth login callback, encrypted refresh and no credential leakage", async (t) => {
  const { ctx } = await context(t);
  const file = join(ctx.home, "stt.mjs");
  await build({
    entryPoints: ["portable/desktop/speech-services.mjs"],
    platform: "node",
    format: "esm",
    bundle: true,
    outfile: file,
  });
  const { speechService } = await import(pathToFileURL(file).href);
  const target = {
    protocol: "stt-chirp-tr",
    model: "chirp_3",
    name: "Chirp",
    url: "https://us-speech.googleapis.com/v2/projects/demo/locations/us/recognizers/_:recognize",
  };
  const cfg = { type: "speechService", target },
    credentials = {
      client: "demo.apps.googleusercontent.com",
      secret: "example",
    };
  const calls = [];
  Object.assign(ctx, {
    offline: () => false,
    fail: (k) => {
      throw Error(k);
    },
    browse: async (u) => {
      const params = new URL(u).searchParams;
      const redirect = new URL(params.get("redirect_uri"));
      assert.equal(redirect.hostname, "127.0.0.1");
      redirect.searchParams.set("code", "demo");
      redirect.searchParams.set("state", params.get("state"));
      await fetch(redirect);
    },
    oauthTransport: async (url, init) => {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      const kind = init.body.get("grant_type");
      calls.push(kind);
      return Response.json(
        kind === "authorization_code"
          ? { refresh_token: "original-refresh" }
          : { access_token: "temporary", token_type: "Bearer" },
      );
    },
  });
  await speechService({ ...cfg, ...credentials, action: "googleConnect" }, ctx);
  const send = () =>
    speechService(
      { ...cfg, wav: wav.toString("base64"), useSaved: true, key: "" },
      ctx,
      async (url, init) => {
        assert.equal(init.headers.Authorization, "Bearer temporary");
        return Response.json({
          results: [{ alternatives: [{ transcript: "ok" }] }],
        });
      },
    );
  assert.equal(await send(), "ok");
  assert.deepEqual(calls, ["authorization_code", "refresh_token"]);
  await speechService({ ...cfg, ...credentials, action: "googleForget" }, ctx);
  await assert.rejects(send(), /invalid/);
});
test("Monthly token costs, numeric service limits and profile routing", async (t) => {
  const { ctx, call, provider, recordTokens, reserveCall, providerFetch } =
    await context(t);
  ctx.studio.profiles[0].price = {
    inputRate: 1,
    outputRate: 2,
    limit: 1,
    perCall: 0.1,
  };
  await reserveCall(target, "chat", ctx);
  await providerFetch(
    target,
    "",
    ctx,
    "chat",
    async () =>
      new Response("ok", {
        headers: {
          "x-ratelimit-remaining-requests": "27",
          "x-ratelimit-reset-requests": "3m2s",
        },
      }),
  )(target.url, {});
  await recordTokens(
    target,
    { inputTokens: 500000, outputTokens: 300000 },
    ctx,
  );
  const info = JSON.parse(await call("inspect"));
  assert.equal(info.tokenCost, 1.1);
  assert.equal(info.remaining, 27);
  assert.equal(info.reset, "3m2s");
  await assert.rejects(reserveCall(target, "chat", ctx), /budget/);
  ctx.studio.routes.translate = "A";
  ctx.run = async (req) => {
    assert.deepEqual(req.target, target);
    assert.match(req.text, /Translate/);
    return "ok";
  };
  assert.equal(
    await provider(
      { type: "provider", action: "translate", text: "Merhaba" },
      ctx,
    ),
    "ok",
  );
});
test("TTS backup only after separate confirmation", async (t) => {
  const { ctx, call } = await context(t);
  const other = { ...target, url: "https://second.example.org/v1" };
  ctx.studio.profiles.push({ label: "B", target: other });
  ctx.studio.routes.ttsBackup = "B";
  await call("store", { key: "main" });
  await call("store", { target: other, key: "backup" });
  let consent = 0;
  ctx.confirm = async () => {
    consent++;
  };
  const result = await call("speak", { text: "hello" }, async (url, init) => {
    if (url.hostname === "example.org")
      return new Response("", { status: 503 });
    assert.equal(consent, 3);
    assert.equal(init.headers.authorization, "Bearer backup");
    return new Response("ID3 verified");
  });
  assert.equal(Buffer.from(result, "base64").toString(), "ID3 verified");
});
test("Hardware estimate distinguishes shared memory and dedicated GPU", () => {
  assert.equal(
    fit(1e9, 5e8, { free: 2e9 }, (_, en) => en),
    "GPU",
  );
  assert.equal(
    fit(1e9, 5e8, { free: 2e9, shared: true }, (_, en) => en),
    "Unified memory",
  );
  assert.match(
    fit(5e9, 5e8, undefined, (_, en) => en),
    /exceed/,
  );
});

test("Vision requires fresh approval, preserves expiry and never reuses primary key", async (t) => {
  const { ctx, visionBackup, reviewedImage, routeProvider } = await context(t);
  const next = { ...target, model: "secondary" };
  ctx.studio.profiles.push({ label: "B", target: next });
  ctx.studio.routes.visionBackup = "B";
  ctx.studio.routes.vision = "A";
  const req = {
    type: "vision",
    frame: "a",
    text: "sample",
    target,
    key: "primary",
  };
  const image = { id: "a", expires: Date.now() + 60000 };
  ctx.confirm = async () => {
    throw Error("declined");
  };
  await assert.rejects(visionBackup(req, image, ctx), /declined/);
  ctx.confirm = async () => {};
  ctx.run = async (r) => {
    assert.equal(reviewedImage(r), image);
    assert.equal((await routeProvider(r, ctx)).target.model, "secondary");
    assert.equal(r.key, "");
    return "ok";
  };
  assert.equal(await visionBackup(req, image, ctx), "ok");
  await assert.rejects(visionBackup(req, { ...image, expires: 0 }, ctx));
});
test("STT requires renewed fallback approval and isolates saved keys", async (t) => {
  const { ctx } = await context(t);
  const file = join(ctx.home, "stt.mjs");
  await build({
    entryPoints: ["portable/desktop/speech-services.mjs"],
    platform: "node",
    format: "esm",
    bundle: true,
    outfile: file,
  });
  const { speechService } = await import(pathToFileURL(file).href);
  Object.assign(ctx, {
    offline: () => false,
    fail: (k) => {
      throw Error(k);
    },
  });
  for (const role of ["primary", "backup"]) {
    const target =
      role === "primary"
        ? {
            model: "nova-3",
            name: "Deepgram",
            protocol: "stt-deepgram-tr",
            url: "https://api.deepgram.com/v1/listen",
          }
        : {
            name: "Gateway",
            model: "custom",
            protocol: "stt-gateway-tr",
            url: "http://127.0.0.1:8000/v1/audio/transcriptions",
          };
    await speechService(
      {
        type: "speechService",
        action: "saveRoute",
        role,
        config: { target, key: role, useSaved: false },
      },
      ctx,
    );
  }
  let approvals = 0;
  ctx.confirm = async () => {
    approvals++;
  };
  const result = await speechService(
    { type: "speechService", action: "routed", wav: wav.toString("base64") },
    ctx,
    async (url, init) => {
      if (new URL(url).hostname === "api.deepgram.com")
        return new Response("", { status: 503 });
      assert.equal(approvals, 3);
      assert.equal(init.headers.Authorization, "Bearer backup");
      return Response.json({ text: "verified" });
    },
  );
  assert.equal(result, "verified");
});
