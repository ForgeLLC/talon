import test from "node:test";
import assert from "node:assert/strict";
import { residency } from "../portable/desktop/residency.mjs";
test("Ollama confirms local-only models and checks loaded state", async () => {
  let active = false,
    confirmations = 0;
  const context = {
    signal: new AbortController().signal,
    choose: (_, en) => en,
    confirm: async () => {
      confirmations++;
    },
  };
  const send = async (url, opts) => {
    assert.equal(opts.redirect, "error");
    assert.equal(new URL(url).origin, "http://127.0.0.1:11434");
    if (url.endsWith("generate")) {
      active = JSON.parse(opts.body).keep_alive === "10m";
      return Response.json({ done: true });
    }
    return Response.json({
      models:
        url.endsWith("tags") || active
          ? [{ name: "model:1" }, { name: "online", remote_host: "remote" }]
          : [],
    });
  };
  const call = (action, model = "model:1") =>
    residency({ action, model }, context, send);
  await assert.rejects(call("load", "online"));
  await assert.rejects(call("load", "missing"));
  await call("load");
  assert.equal(await call("resident"), "model:1");
  await call("unload");
  assert.equal(active, false);
  assert.equal(confirmations, 2);
});
