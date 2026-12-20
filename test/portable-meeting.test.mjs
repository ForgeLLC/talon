import test from "node:test";
import assert from "node:assert/strict";
import { callStatus, speechStatus } from "../portable/desktop/meeting.mjs";
test("Distinguish meeting titles from idle clients without exporting titles", () => {
  for (const [app, title] of [
    ["zoom.Zoom", "Zoom Meeting"],
    ["Microsoft Teams", "Proje Toplantısı"],
    ["Safari", "Meet - abc-abcd-efg"],
    ["chromium", "Görüşme | Teams"],
    ["Slack", "Huddle"],
  ]) {
    assert.equal(callStatus([{ app, title }]), "meeting");
  }
  assert.equal(
    callStatus([
      { app: "Zoom", title: "Zoom Workplace" },
      { app: "Teams", title: "Microsoft Teams" },
      { app: "TextEdit", title: "Zoom Meeting" },
    ]),
    "clear",
  );
  for (const rows of [
    [],
    null,
    [{}],
    Array(100).fill({ app: "a", title: "b" }),
  ])
    assert.equal(callStatus(rows), "unknown");
});
test("Disabled checks never read windows. Missing permission, malformed results and Wayland mute speech", async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const list = async (path, args, data) => {
    calls++;
    assert.deepEqual(JSON.parse(data), { action: "list" });
    return JSON.stringify([{ app: "Zoom", title: "Zoom Meeting" }]);
  };
  assert.equal(
    await speechStatus(false, signal, list, "darwin", false, "."),
    "clear",
  );
  assert.equal(
    await speechStatus(true, signal, list, "linux", true, "."),
    "unknown",
  );
  assert.equal(calls, 0);
  for (const os of ["darwin", "linux"]) {
    assert.equal(
      await speechStatus(true, signal, list, os, false, "."),
      "meeting",
    );
    for (const bad of [
      async () => {
        throw Error();
      },
      async () => "invalid",
    ])
      assert.equal(
        await speechStatus(true, signal, bad, os, false, "."),
        "unknown",
      );
  }
  assert.equal(calls, 2);
  await assert.rejects(
    speechStatus(true, AbortSignal.abort(), list, "darwin", false, "."),
    { name: "AbortError" },
  );
});
