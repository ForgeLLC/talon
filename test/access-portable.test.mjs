import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewAccess, accessTool } from "../portable/desktop/access.mjs";
const control = {
  role: "button",
  name: "Zoom In",
  enabled: true,
  path: [0, 1],
};
const view = { app: "Editor", title: "Document", pid: 200, items: [control] };
test("AX control selection allows only unique known buttons without field values", () => {
  const result = reviewAccess({
    ...view,
    items: [
      control,
      { ...control, name: "Delete" },
      { ...control, name: "Yakınlaştır" },
      { ...control, name: "Zoom Out", enabled: false },
      { ...control, name: "Show Sidebar", role: "field" },
    ],
  });
  assert.deepEqual(
    result.items.map((c) => c.actionable),
    [true, false, true, false, false],
  );
  assert.deepEqual(result.entries.get(result.items[0].id), control);
  assert.equal(
    reviewAccess({ ...view, items: [control, { ...control, path: [2] }] })
      .entries.size,
    0,
  );
  assert.throws(() =>
    reviewAccess({ ...view, items: [{ ...control, value: "not allowed" }] }),
  );
  assert.throws(() =>
    reviewAccess({ ...view, items: [{ ...control, path: [999] }] }),
  );
  assert.throws(() =>
    reviewAccess({ ...view, items: Array(101).fill(control) }),
  );
});
test("AX expired and unapproved selection never reaches native helper", async () => {
  const opts = {
    signal: new AbortController().signal,
    confirm: async () => {
      throw Error("declined");
    },
    native: () => assert.fail(),
    choose: (_, en) => en,
    fail: (key) => {
      throw Error(key);
    },
  };
  await assert.rejects(
    accessTool({ action: "press", id: "fake" }, opts),
    /stale/,
  );
  await assert.rejects(accessTool({ action: "scan" }, opts), /declined/);
});
