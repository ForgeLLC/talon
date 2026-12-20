import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const source = await build({
  entryPoints: ["portable/desktop/speech-services.mjs"],
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
});
const { speechService } = await import(
  "data:text/javascript;base64," +
    Buffer.from(source.outputFiles[0].contents).toString("base64")
);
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
const req = {
  type: "speechService",
  wav: wav.toString("base64"),
  key: "fixture",
  target: {
    model: "nova-3",
    name: "Deepgram",
    protocol: "stt-deepgram-tr",
    url: "https://api.deepgram.com/v1/listen",
  },
};
const opts = {
  choose: (_, en) => en,
  signal: new AbortController().signal,
  offline: () => false,
  confirm: async () => {},
  fail: (k) => {
    throw Error(k);
  },
};
test("Reviewed WAV goes to the approved provider once, without redirecting", async () => {
  let approved = false,
    count = 0;
  const result = await speechService(
    req,
    {
      ...opts,
      confirm: async (message) => {
        assert.ok(message.includes(req.target.url));
        assert.ok(!message.includes(req.key));
        approved = true;
      },
    },
    async (url, init) => {
      count++;
      assert.ok(approved);
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      assert.equal(url.origin, "https://api.deepgram.com");
      assert.equal(url.searchParams.get("language"), "tr");
      assert.equal(init.headers.Authorization, "Token fixture");
      assert.deepEqual(Buffer.from(await init.body.arrayBuffer()), wav);
      return Response.json({
        results: {
          channels: [{ alternatives: [{ transcript: "Türkçe metin" }] }],
        },
      });
    },
  );
  assert.equal(result, "Türkçe metin");
  assert.equal(count, 1);
});
test("Offline lock, aborted or declined request, invalid audio, stale credentials block speech transmission", async () => {
  let calls = 0;
  const send = (input, options) =>
    speechService(input, { ...opts, ...options }, async () => {
      calls++;
      throw Error();
    });
  await assert.rejects(send(req, { offline: () => true }), /offline/);
  let offline = false;
  await assert.rejects(
    send(req, {
      offline: () => offline,
      confirm: () => {
        offline = true;
      },
    }),
    /offline/,
  );
  await assert.rejects(
    send(req, {
      confirm: () => {
        throw Error("declined");
      },
    }),
    /declined/,
  );
  await assert.rejects(send(req, { signal: AbortSignal.abort() }));
  await assert.rejects(send({ ...req, wav: "YQ==" }), /wav/);
  await assert.rejects(
    send({ ...req, key: "talon-google:fixture" }),
    /invalid/,
  );
  await assert.rejects(
    send({
      ...req,
      target: { ...req.target, url: "https://invalid.example/" },
    }),
    /invalid/,
  );
  assert.equal(calls, 0);
});
