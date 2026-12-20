import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { login } from "../runtime/google-login.ts";
import { quota } from "../runtime/diagnostics.ts";
import {
  backupRequest,
  batchQuote,
  quote,
  suggestions,
} from "../src/modelPolicy.ts";
test("Yedek politika kapsamı dışına veri çıkarmaz", () => {
  const request = {
    mode: "chat",
    messages: [
      { role: "user", content: "önceki" },
      { role: "user", content: "son" },
    ],
  };
  const b = { id: "backup", name: "Yedek", scopes: ["text"] };
  assert.deepEqual(backupRequest(request, b).messages, [request.messages[1]]);
  assert.equal(
    backupRequest({ ...request, screen: { ocr: "hassas" } }, b),
    undefined,
  );
  assert.equal(backupRequest({ ...request, audio: "secret" }, b), undefined);
  assert.equal(backupRequest({ ...request, mode: "computer" }, b), undefined);
  assert.deepEqual(
    backupRequest(request, { ...b, scopes: ["text", "history"] }).messages,
    request.messages,
  );
});
test("Maliyet ve bellek hesapları", () => {
  const clip = Buffer.alloc(320044).toString("base64");
  assert.deepEqual(quote(clip, { fee: 7, minute: 60, cap: 100, used: 84 }), {
    seconds: 10,
    cost: 17,
    blocked: true,
  });
  assert.equal(suggestions(32, 16, 1).length, 0);
  assert.ok(suggestions(32, 16, 16).some((v) => v.includes("7B")));
  assert.match(
    quota(
      new Headers({
        "anthropic-ratelimit-requests-reset": "2026-12-10T00:00:00Z",
      }),
    ),
    /2026/,
  );
});
test("Google masaüstü onayı yalnızca yerel geri çağrı, state ve PKCE ile tamamlanır", async () => {
  const config = {
    name: "Test",
    model: "chirp_3",
    protocol: "stt-chirp-tr",
    url: "https://eu-speech.googleapis.com/v2/projects/demo/locations/eu/recognizers/_:recognize",
  };
  let params;
  const result = await login(
    { config, client_id: "test.apps.googleusercontent.com" },
    async (url) => {
      const google = new URL(url);
      assert.equal(google.host, "accounts.google.com");
      params = google.searchParams;
      const cb = new URL(params.get("redirect_uri"));
      assert.equal(cb.hostname, "127.0.0.1");
      assert.equal((await fetch(cb)).status, 400);
      cb.searchParams.set("state", params.get("state"));
      cb.searchParams.set("code", "demo-code");
      cb.searchParams.append("code", "unexpected");
      assert.equal((await fetch(cb)).status, 400);
      cb.searchParams.set("code", "demo-code");
      assert.equal((await fetch(cb)).status, 200);
    },
    async (url, { body, redirect }) => {
      assert.equal(redirect, "error");
      assert.equal(url, "https://oauth2.googleapis.com/token");
      assert.equal(body.get("code"), "demo-code");
      assert.equal(
        createHash("sha256")
          .update(body.get("code_verifier"))
          .digest("base64url"),
        params.get("code_challenge"),
      );
      return Response.json({ refresh_token: "demo-token" });
    },
  );
  assert.match(result.packed, /demo-token/);
});

test("On ses kaydında küsurat her görev için yukarı yuvarlanır ve sınırlar gönderimden önce denetlenir", () => {
  const clips = Array(10).fill(Buffer.alloc(320044).toString("base64"));
  const limits = {
    fee: 7,
    minute: 61,
    cap: 180,
    used: 0,
    total: 4,
    ceiling: 14,
  };
  assert.deepEqual(batchQuote(clips, limits), {
    cost: 180,
    seconds: 100,
    reason: "",
  });
  assert.match(batchQuote(clips, { ...limits, total: 5 }).reason, /görev/);
  assert.match(batchQuote(clips, { ...limits, used: 1 }).reason, /harcama/);
});
test("Yenileme ve yeniden deneme süreleri sınırlı başlıklardan okunur", () => {
  const q = quota(
    new Headers({
      "retry-after": "Sun, 06 Nov 1994 08:49:37 GMT",
      "anthropic-ratelimit-input-tokens-reset": "3m30s",
      "retry-after-ms": "120",
      "x-ratelimit-remaining": "bad",
    }),
  );
  assert.match(q, /1994/);
  assert.match(q, /3m30s/);
  assert.match(q, /120/);
  assert.doesNotMatch(q, /bad/);
});
