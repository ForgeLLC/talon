import test from "node:test";
import assert from "node:assert/strict";
import {
  microphoneTarget,
  lighterModel,
  frameInterval,
} from "../src/devicePolicy.ts";

test("Kulaklık çıkarıldığında yalnızca mevcut masa profiline geçiş öner", () => {
  const input = (deviceId) => ({ kind: "audioinput", deviceId });
  const select = (list) => microphoneTarget(list, "usb", "desk");
  assert.equal(select([input("usb"), input("desk")]), "headset");
  assert.equal(select([input("desk")]), "desk");
  for (const list of [
    [],
    [input("")],
    [input("default")],
    [input("missing")],
    [{ kind: "audiooutput", deviceId: "usb" }],
  ])
    assert.equal(select(list), undefined);
});
test("Pil önerisi bilinen daha küçük yerel modelle sınırlı", () => {
  const entry = (model, url = "http://localhost:11434") => ({
    id: model,
    name: model,
    model,
    url,
  });
  const large = entry("qwen:14b"),
    small = entry("llama-3.2-1.5b-instruct");
  assert.equal(
    lighterModel(
      [large, small, entry("cloud:1b", "https://example.org"), entry("x:7b")],
      large,
    ),
    small,
  );
  assert.equal(lighterModel([large], small), undefined);
  assert.equal(lighterModel([small], entry("unknown")), undefined);
});
test("Sahne boşta saniyede en çok dört kare, etkinlikte 25 kare hedefler", () => {
  assert.equal(frameInterval(false, false, 8000), 250);
  assert.equal(frameInterval(true, false, 9000), 40);
  assert.equal(frameInterval(false, true, 0), 500);
});
