import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pronunciation } from "../src/voice.ts";
import {
  wavWordCues,
  captionIndex,
  speechChunk,
} from "../src/voiceLanguage.ts";

function markedWav() {
  const b = Buffer.alloc(104 + 32000);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("cue ", 36);
  b.writeUInt32LE(52, 40);
  b.writeUInt32LE(2, 44);
  for (let i = 0; i < 2; i++) {
    b.writeUInt32LE(i + 1, 48 + i * 24);
    b.write("data", 56 + i * 24);
    b.writeUInt32LE(i * 4000, 68 + i * 24);
  }
  b.write("data", 96);
  b.writeUInt32LE(32000, 100);
  return b;
}
test(
  "TTS akışının ilk cümlesi sohbet bitmeden WAV işaretleriyle hazır",
  { timeout: 15000 },
  async (t) => {
    let stream, requested;
    const server = createServer(async (req, res) => {
      let raw = "";
      for await (const data of req) raw += data;
      if (req.url === "/speech") {
        requested = JSON.parse(raw);
        res.writeHead(200, { "Content-Type": "audio/wav" });
        res.end(markedWav());
        return;
      }
      stream = res;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        'data: {"choices":[{"index":0,"delta":{"content":"Merhaba dünya. Ve "},"finish_reason":null}]}\n\n',
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const children = [];
    t.after(() => {
      for (const child of children) child.kill();
      server.closeAllConnections();
      server.close();
    });
    function run(protocol, path, request) {
      const child = spawn("./node.exe", ["worker.cjs"], {
        cwd: "src-tauri/engine",
        windowsHide: true,
      });
      children.push(child);
      const lines = createInterface({ input: child.stdout });
      child.stdin.end(
        JSON.stringify({
          profile: { name: "Test", protocol, model: "test", url: base + path },
          key: "test",
          request,
        }),
      );
      return lines[Symbol.asyncIterator]();
    }
    const chat = run("compatible", "/v1", {
      mode: "chat",
      messages: [{ role: "user", content: "Soru" }],
      speechTicket: crypto.randomUUID(),
    });
    const first = JSON.parse((await chat.next()).value);
    assert.equal(first.sentence, "Merhaba dünya.");
    const speech = run("tts-compatible", "/speech", {
      mode: "tts",
      voice: "test",
      text: first.sentence,
    });
    const result = JSON.parse((await speech.next()).value);
    assert.equal(requested.input, first.sentence);
    assert.equal(stream.writableEnded, false);
    const cues = wavWordCues(
      Buffer.from(result.audio, "base64"),
      first.sentence,
    );
    assert.deepEqual(cues, [
      [0, 0],
      [0.25, 8],
    ]);
    assert.equal(captionIndex(first.sentence, cues, 0.26, 1), 1);
    stream.end(
      'data: {"choices":[{"index":0,"delta":{"content":"bitti."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    );
    assert.equal(
      JSON.parse((await chat.next()).value).text,
      "Merhaba dünya. Ve bitti.",
    );
  },
);
test("Geçersiz WAV işaretlerinde kesin zamanlama yapılmaz", () => {
  const wav = markedWav();
  assert.deepEqual(wavWordCues(wav, "tek"), []);
  wav.writeUInt32LE(90000, 92);
  assert.deepEqual(wavWordCues(wav, "iki kelime"), []);
  assert.deepEqual(wavWordCues(wav.subarray(0, 90), "iki kelime"), []);
});
test("Telaffuz değişince OCR konumu ve uzun yanıtın devamı korunur", () => {
  const { spoken, indices } = pronunciation(
    "API ile açık kaynak dene",
    "API=ey pi ay\naçık kaynak=özgür",
  );
  assert.equal(spoken, "ey pi ay ile özgür dene");
  assert.deepEqual(indices, [0, 0, 0, 1, 2, 4]);
  const input = "a".repeat(319) + "𐐀son";
  const chunk = speechChunk(input);
  assert.equal(chunk.text.length, 319);
  assert.equal(chunk.rest, "𐐀son");
});
