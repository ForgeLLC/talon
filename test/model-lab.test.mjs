import test from "node:test";
import assert from "node:assert/strict";
import { quota, diagnosis } from "../runtime/diagnostics.ts";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
test("Tanı ve kota verisi kişisel başlıkları dışlar", () => {
  assert.match(
    diagnosis(
      new Error("api", {
        cause: Object.assign(new Error(), { code: "ENOTFOUND" }),
      }),
    ),
    /DNS/,
  );
  assert.match(
    diagnosis(
      Object.assign(new Error(), { code: "ERR_TLS_CERT_ALTNAME_INVALID" }),
    ),
    /TLS/,
  );
  assert.match(diagnosis(null, 401), /Yetki/);
  assert.match(diagnosis(null, 404), /model/);
  assert.equal(
    quota(
      new Headers({
        "x-ratelimit-remaining-requests": "21",
        "x-ratelimit-reset-requests": "1m",
        "x-ratelimit-remaining-tokens": "not-a-number",
        authorization: "secret",
      }),
    ),
    "İstek · 21 / İstek yenileme · 1m",
  );
});
test("Araç çağrısı ve kesinti ayrımı", async (t) => {
  const server = createServer(async (req, res) => {
    req.resume();
    res.setHeader("Content-Type", "application/json");
    res.setHeader("x-ratelimit-remaining-requests", "3");
    if (req.url.includes("/outage/")) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: { message: "service unavailable" } }));
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "probe",
                  type: "function",
                  function: { name: "talon_probe", arguments: '{"value":7}' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  for (const mode of ["normal", "outage"]) {
    const child = spawn(
      process.execPath,
      [process.env.TALON_TEST_WORKER || "src-tauri/engine/worker.cjs"],
      { windowsHide: true },
    );
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (v) => (output += v));
    child.stdin.end(
      JSON.stringify({
        profile: {
          name: "Probe",
          model: "model",
          protocol: "compatible",
          url: "http://127.0.0.1:" + server.address().port + "/" + mode,
        },
        key: "dummy",
        request: { mode: "tools", messages: [] },
      }),
    );
    await new Promise((r) => child.on("close", r));
    const reply = JSON.parse(output);
    assert.equal(reply.quota, "İstek · 3");
    if (mode === "outage") assert.equal(reply.transient, true);
    else assert.match(reply.text, /doğrulandı/);
  }
});
