import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
for (const transport of ["sse", "json", "reject"])
  test("İlk cümle · " + transport, { timeout: 12000 }, async (t) => {
    let calls = 0;
    const ticket = crypto.randomUUID();
    const text = "Merhaba dünya. İkinci cümle.";
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      calls++;
      if (transport === "sse") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        for (const token of ["Merhaba ", "dünya.", " İkinci ", "cümle."]) {
          res.write(
            "data: " +
              JSON.stringify({
                choices: [
                  { index: 0, delta: { content: token }, finish_reason: null },
                ],
              }) +
              "\n\n",
          );
        }
        res.write(
          'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        );
        res.end("data: [DONE]\n\n");
      } else {
        if (transport === "reject" && request.stream) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "stream unsupported" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: text },
                finish_reason: "stop",
              },
            ],
          }),
        );
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const child = spawn("./node.exe", ["worker.cjs"], {
      cwd: "src-tauri/engine",
      windowsHide: true,
    });
    t.after(() => {
      child.kill();
      server.close();
    });
    const lines = createInterface({ input: child.stdout });
    child.stdin.end(
      JSON.stringify({
        profile: {
          name: "Test",
          protocol: "compatible",
          model: "test",
          url: "http://127.0.0.1:" + server.address().port + "/v1",
        },
        key: "test",
        request: {
          mode: "chat",
          speechTicket: ticket,
          messages: [{ role: "user", content: "Soru" }],
        },
      }),
    );
    const events = [];
    for await (const line of lines) events.push(JSON.parse(line));
    if (transport === "sse")
      assert.deepEqual(events.shift(), { ticket, sentence: "Merhaba dünya." });
    assert.equal(events.length, 1);
    assert.equal(events[0].text, text, JSON.stringify(events));
    assert.equal(calls, transport === "reject" ? 2 : 1);
  });
