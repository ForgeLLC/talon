import test from "node:test";
import assert from "node:assert/strict";
import { catalog } from "../src/speech.ts";
import { transcribe } from "../runtime/stt.ts";
const wav = Buffer.alloc(32044);
wav.write("RIFF");
wav.write("WAVEfmt ", 8);
wav.write("data", 36);
for (const [offset, value] of [
  [4, 32036],
  [16, 16],
  [24, 16000],
  [28, 32000],
  [40, 32000],
])
  wav.writeUInt32LE(value, offset);
for (const [offset, value] of [
  [20, 1],
  [22, 1],
  [32, 2],
  [34, 16],
])
  wav.writeUInt16LE(value, offset);
const request = { mode: "stt", audio: wav.toString("base64") };
test("Chirp 3 OAuth yalnızca Google hedefinde yenilenir", async () => {
  const { packGoogle } = await import("../src/ModelOAuth.ts");
  const key = packGoogle(
    "demo.apps.googleusercontent.com",
    "client-secret",
    "refresh-value",
  );
  const profile = {
    name: "Chirp",
    model: "chirp_3",
    protocol: "stt-chirp-tr",
    url: "https://eu-speech.googleapis.com/v2/projects/demo/locations/eu/recognizers/_:recognize",
  };
  let calls = 0;
  const reply = await transcribe(
    { profile, key, request },
    async (url, options) => {
      calls++;
      assert.equal(options.redirect, "error");
      if (calls === 1) {
        assert.equal(url, "https://oauth2.googleapis.com/token");
        assert.equal(options.body.get("refresh_token"), "refresh-value");
        assert.equal(options.body.get("grant_type"), "refresh_token");
        assert.ok(!options.body.toString().includes(request.audio));
        return Response.json({
          token_type: "Bearer",
          access_token: "temporary",
        });
      }
      assert.equal(String(url), profile.url);
      assert.equal(options.headers.Authorization, "Bearer temporary");
      assert.ok(!JSON.stringify(options).includes("refresh-value"));
      return Response.json({
        results: [{ alternatives: [{ transcript: "Başarılı" }] }],
      });
    },
  );
  assert.equal(calls, 2);
  assert.equal(reply.text, "Başarılı");
  const quotaReached = await transcribe(
    { profile, key, request },
    async (url, options) => {
      if (String(url) === "https://oauth2.googleapis.com/token") {
        assert.equal(options.body.get("refresh_token"), "refresh-value");
        return Response.json({
          token_type: "Bearer",
          access_token: "second-access",
        });
      }
      assert.equal(options.headers.Authorization, "Bearer second-access");
      return new Response(null, {
        status: 429,
        headers: { "x-ratelimit-remaining-requests": "0", "retry-after": "12" },
      });
    },
  );
  assert.equal(quotaReached.transient, true);
  assert.match(quotaReached.quota, /İstek · 0/);
  assert.match(quotaReached.quota, /12/);
  assert.doesNotMatch(
    JSON.stringify(quotaReached),
    /refresh-value|second-access/,
  );
  const denied = await transcribe(
    { profile, key, request },
    async () => new Response("refresh-value", { status: 401 }),
  );
  assert.match(denied.error, /401/);
  assert.ok(!JSON.stringify(denied).includes("refresh-value"));
  await assert.rejects(
    transcribe(
      {
        key,
        request,
        profile: {
          ...profile,
          protocol: "stt-gateway-tr",
          url: "https://example.com",
        },
      },
      async () => {
        calls++;
      },
    ),
  );
  assert.equal(calls, 2);
});
for (const [name, model, kind, base] of catalog) {
  const url =
    base ||
    (kind === "alibaba"
      ? "https://demo.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions"
      : kind === "azure"
        ? "https://demo.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe"
        : "https://eu-speech.googleapis.com/v2/projects/demo/locations/eu/recognizers/_:recognize");
  const input = {
    request,
    profile: {
      name,
      model: model || "demo",
      protocol: "stt-" + kind + "-tr",
      url,
    },
    key: "test-key",
  };
  test(name, async () => {
    const text = "Merhaba",
      channels = [{ alternatives: [{ transcript: text }] }];
    const output = await transcribe(
      input,
      async (target, { headers, body, redirect }) => {
        assert.equal(redirect, "error");
        assert.equal(target.origin, new URL(url).origin);
        assert.ok(Object.values(headers).some((v) => v.endsWith(input.key)));
        if (kind === "form" || kind === "gateway")
          assert.equal(body.get("model"), input.profile.model);
        if (kind === "scribe") assert.equal(body.get("model_id"), model);
        if (kind === "assembly") assert.equal(headers["X-AAI-Model"], model);
        if (kind === "deepgram")
          assert.equal(target.searchParams.get("language"), "tr");
        return Response.json(
          {
            alibaba: { choices: [{ message: { content: text } }] },
            azure: { combinedPhrases: [{ text }] },
            deepgram: { results: { channels } },
            chirp: { results: channels },
            gemini: { steps: [{ content: [{ text }] }] },
          }[kind] || { text },
        );
      },
    );
    assert.equal(output.text, text);
    let called = false;
    await assert.rejects(
      transcribe(
        {
          ...input,
          profile: { ...input.profile, url: "http://unsafe.example/audio" },
        },
        async () => {
          called = true;
        },
      ),
    );
    await assert.rejects(
      transcribe(
        { ...input, request: { ...request, audio: "AAAA" } },
        async () => {
          called = true;
        },
      ),
    );
    assert.equal(called, false);
  });
}
