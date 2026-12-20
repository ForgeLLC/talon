import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { promptFor, validateDecision, parsePoint } from "../src/decision.ts";
import discover from "../runtime/discover.cjs";
test("Görsel karar türü, güven ve kanıt doğrulaması", () => {
  const q = {
    kind: "choice",
    question: "Etkin sekme hangisi?",
    choices: ["Dosya", "Giriş"],
  };
  const row = {
    confidence: 0.84,
    value: "Giriş",
    evidence: "Sekmenin altı çizili.",
  };
  assert.ok(promptFor(q).includes("Dosya"));
  assert.deepEqual(validateDecision(q, JSON.stringify(row)), row);
  for (const change of [
    { value: "Bildirim" },
    { confidence: 1.1 },
    { confidence: -1 },
    { value: null },
    { evidence: "" },
    { action: "click" },
  ])
    assert.throws(() =>
      validateDecision(q, JSON.stringify({ ...row, ...change })),
    );
  for (const [kind, value] of [
    ["predicate", true],
    ["score", 8],
    ["predicate", false],
  ])
    assert.equal(
      validateDecision({ ...q, kind }, JSON.stringify({ ...row, value })).value,
      value,
    );
  assert.throws(() => promptFor({ ...q, choices: ["A", "A"] }));
});
test("İmleç modelinde izinsiz eylem, düşük güven ve taşan hedef reddedilir", () => {
  const p = { x: 0.4, y: 0.25, confidence: 0.91 };
  assert.deepEqual(parsePoint(JSON.stringify(p)), p);
  for (const change of [
    { confidence: 0.5 },
    { x: 1 },
    { y: -1 },
    { click: true },
  ])
    assert.throws(() => parsePoint(JSON.stringify({ ...p, ...change })));
});
test("Yerel keşif model listesini sınırlar ve yönlendirmeyi izlemez", async () => {
  let redirect = false;
  const server = createServer((req, res) => {
    if (redirect) {
      res.writeHead(302, { location: "/other" });
      res.end();
      return;
    }
    res.end(
      JSON.stringify({
        data: [{ id: "test:1" }, { id: "test:1" }, { id: "invalid model" }],
      }),
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const scan = () => discover.probe("test", server.address().port);
    assert.deepEqual((await scan()).models, ["test:1"]);
    redirect = true;
    assert.deepEqual((await scan()).models, []);
  } finally {
    server.close();
  }
});
