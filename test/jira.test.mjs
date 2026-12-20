import { test } from "node:test";
import assert from "node:assert/strict";
import { jiraIssue } from "../extension/jira.js";
test("Jira geçişi değişen sürümde durur ve başarıyı tekrar okur", async () => {
  const origin = "https://ornek.atlassian.net";
  globalThis.location = new URL(origin + "/browse/ABC-2");
  globalThis.document = { hidden: false };
  let version = "1",
    status = "1",
    writes = 0,
    screen = false;
  globalThis.fetch = async (url, options) => {
    if (options.method === "POST") {
      writes++;
      status = "2";
      return { ok: true };
    }
    const transitions = [
      { name: "Bitir", id: 7, to: { id: 2, name: "Bitti" }, hasScreen: screen },
    ];
    return {
      ok: true,
      json: async () =>
        url.includes("expand=")
          ? { transitions }
          : {
              key: "ABC-2",
              fields: { status: { id: status }, updated: version },
            },
    };
  };
  const { transitions } = await jiraIssue(origin, null);
  version = "2";
  assert.ok((await jiraIssue(origin, transitions[0])).error);
  version = "1";
  screen = true;
  assert.ok((await jiraIssue(origin, transitions[0])).error);
  assert.equal(writes, 0);
  screen = false;
  assert.equal((await jiraIssue(origin, transitions[0])).done, "ABC-2 · Bitti");
  assert.ok((await jiraIssue(origin, transitions[0])).error);
  assert.equal(writes, 1);
  assert.ok((await jiraIssue("https://example.org", null)).error);
});
