import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
async function request(t, mode, reply, audio, screen, protocol) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    calls.push(JSON.parse(raw));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(reply(calls.length)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const child = spawn("./node.exe", ["worker.cjs"], {
    cwd: "src-tauri/engine",
    windowsHide: true,
  });
  t.after(() => child.kill());
  let text = "";
  child.stdout.setEncoding("utf8").on("data", (data) => (text += data));
  child.stdin.end(
    JSON.stringify({
      profile: {
        protocol: protocol ?? (mode === "computer" ? "openai" : "compatible"),
        name: "Test",
        model: "test",
        url: "http://127.0.0.1:" + server.address().port + "/v1",
      },
      key: "test",
      request: {
        mode,
        messages: [{ role: "user", content: "Merhaba" }],
        audio,
        screen,
      },
    }),
  );
  await new Promise((resolve) => child.on("close", resolve));
  return { calls, result: JSON.parse(text) };
}
const chat = () => ({
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "Merhaba" },
      finish_reason: "stop",
    },
  ],
});
test("OpenAI uyumlu sohbet", async (t) => {
  const { result } = await request(t, "chat", chat);
  assert.equal(result.text, "Merhaba");
});
test("WAV veri aktarımı", async (t) => {
  const wav = Buffer.alloc(3244);
  wav.write("RIFF");
  wav.write("WAVEfmt ", 8);
  wav.write("data", 36);
  for (const [offset, value] of [
    [4, 3236],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, 3200],
  ])
    wav.writeUInt32LE(value, offset);
  for (const [offset, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    wav.writeUInt16LE(value, offset);
  const audio = wav.toString("base64");
  const { calls, result } = await request(t, "chat", chat, audio);
  assert.equal(result.text, "Merhaba");
  assert.deepEqual(calls[0].messages[0].content[0].input_audio, {
    data: audio,
    format: "wav",
  });
});
test("Hatalı ses ağa çıkmaz", async (t) => {
  const { calls, result } = await request(t, "chat", chat, "AAAA");
  assert.ok(result.error);
  assert.equal(calls.length, 0);
});
test(
  "Edge üzerinde Responses computer_call → ekran görüntüsü → sonuç",
  { timeout: 30000 },
  async (t) => {
    const { calls, result } = await request(t, "computer", (step) => ({
      id: "resp_" + step,
      object: "response",
      created_at: 1730000000,
      status: "completed",
      model: "test",
      usage: { input_tokens: 32, output_tokens: 20, total_tokens: 52 },
      output:
        step === 1
          ? [
              {
                id: "cu_1",
                type: "computer_call",
                call_id: "call_1",
                status: "completed",
                actions: [{ type: "type", text: "Talon yazdı" }],
                pending_safety_checks: [],
              },
            ]
          : [
              {
                id: "msg_1",
                type: "message",
                role: "assistant",
                status: "completed",
                content: [
                  { type: "output_text", text: "Tamam", annotations: [] },
                ],
              },
            ],
    }));
    assert.ok(
      result.text?.includes("Talon yazdı"),
      JSON.stringify({ result, count: calls.length }),
    );
    assert.equal(calls.length, 2);
    assert.ok(
      calls[1].input.some(
        (i) =>
          i.type === "computer_call_output" &&
          i.output.image_url.startsWith("data:image/png;base64,"),
      ),
    );
  },
);

test("Ekran metni yalnızca mevcut mesajın içinde", async (t) => {
  const { calls } = await request(t, "chat", chat, undefined, {
    ocr: "TALON TEST",
  });
  assert.match(JSON.stringify(calls[0].messages), /TALON TEST/);
});
test("Görüntü, görüntü parçası olarak gönderilir", async (t) => {
  const { calls } = await request(t, "chat", chat, undefined, {
    image: "/9j/2Q==",
  });
  assert.match(JSON.stringify(calls[0].messages), /data:image\/jpeg;base64/);
});
test("Kesik yanıt tam karar sayılmaz", async (t) => {
  const { result } = await request(t, "chat", () => {
    const r = chat();
    r.choices[0].finish_reason = "length";
    return r;
  });
  assert.match(result.error, /tamamlanmadı/);
  assert.equal(result.text, undefined);
});
const answer =
  '{"action":"select","index":0,"reason":"Göster","expected":"Ara"}';
const providerReply = {
  compatible: () => ({
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: answer },
        finish_reason: "stop",
      },
    ],
  }),
  openai: () => ({
    id: "resp_1",
    object: "response",
    created_at: 1730000000,
    status: "completed",
    model: "test",
    usage: { input_tokens: 32, output_tokens: 20, total_tokens: 52 },
    output: [
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: answer, annotations: [] }],
      },
    ],
  }),
  anthropic: () => ({
    id: "msg_test",
    type: "message",
    model: "test",
    role: "assistant",
    content: [{ type: "text", text: answer }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 22, output_tokens: 8 },
  }),
  google: () => ({
    candidates: [
      {
        index: 0,
        content: { role: "model", parts: [{ text: answer }] },
        finishReason: "STOP",
      },
    ],
    usageMetadata: {
      promptTokenCount: 22,
      candidatesTokenCount: 8,
      totalTokenCount: 30,
    },
  }),
};
for (const protocol of Object.keys(providerReply)) {
  for (const input of ["ocr", "image"]) {
    test("Karar modeli · " + protocol + " · " + input, async (t) => {
      const screen =
        input === "ocr" ? { ocr: "Örnek denetim" } : { image: "/9j/2Q==" };
      const { calls, result } = await request(
        t,
        "chat",
        providerReply[protocol],
        undefined,
        screen,
        protocol,
      );
      assert.equal(result.text, answer, JSON.stringify(result));
      assert.equal(calls.length, 1);
      assert.ok(JSON.stringify(calls[0]).includes(screen[input]));
      assert.ok(JSON.stringify(calls[0]).includes("Merhaba"));
    });
  }
}
