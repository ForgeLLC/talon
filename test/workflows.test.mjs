import test from "node:test";
import assert from "node:assert/strict";
import { plugin, next, create, snapshot } from "../src/flowState.ts";
const plan = {
  name: "Akış",
  steps: [
    { tool: "question", when: "always" },
    { tool: "notepad", when: "yes" },
    { tool: "calc", when: "no" },
  ],
};
test("Yetkisiz eklenti adımları, gizli alanlar ve sorusuz koşullar reddedilir", () => {
  for (const step of [
    { tool: "network", when: "always" },
    { tool: "calc", when: "yes" },
    { tool: "calc", when: "always", payload: "run" },
  ])
    assert.equal(plugin.safeParse({ ...plan, steps: [step] }).success, false);
});
test("Son onaylanmış adımdan ilerle, seçilmeyen dalı atla", () => {
  const start = create(plugin.parse(plan));
  const yes = next(start, true);
  assert.equal(yes.index, 1);
  assert.equal(next(start, false).index, 2);
  const saved = snapshot.parse({ ...yes, verify: true });
  assert.deepEqual(next(saved), {
    plan,
    index: 3,
    answer: true,
    verify: false,
  });
  assert.equal(snapshot.safeParse({ ...saved, index: 4 }).success, false);
});

