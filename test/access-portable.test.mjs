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
import { locate } from "../portable/desktop/access.mjs";
test("Exact role and label locate blocks duplicates, disabled wait targets and changed windows", () => {
  const req = { action: "wait", name: "Zoom In", role: "button" };
  assert.equal(locate(view, req).control.name, "Zoom In");
  assert.equal(
    locate({ ...view, items: [{ ...control, enabled: false }] }, req),
    null,
  );
  assert.equal(locate(view, { ...req, role: "tab" }), null);
  assert.equal(locate(view, { ...req, name: "Zoom" }), null);
  assert.throws(
    () => locate({ ...view, items: [control, control] }, req),
    /ambiguous/,
  );
  assert.throws(() => locate({ ...view, pid: 999 }, req, view), /stale/);
  assert.throws(
    () => locate({ ...view, title: "changed" }, req, view),
    /stale/,
  );
});
test("Field editing requires one enabled label and distinct permission from button activation", () => {
  const field = { ...control, role: "field", name: "Name" };
  const review = (items) => reviewAccess({ ...view, items }).items[0];
  assert.equal(review([field]).writable, true);
  assert.equal(review([field]).actionable, false);
  assert.equal(review([field, { ...field, path: [3] }]).writable, false);
  assert.equal(review([{ ...field, enabled: false }]).writable, false);
  assert.equal(review([control]).writable, false);
});
