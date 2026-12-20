import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { resolve } from "node:path";
import { session, approvedDocument } from "../runtime/bridge/jobs.mjs";
const entry = resolve("runtime/bridge/cli.mjs");
test("CLI belge kapsamını sınırlar, içeriği ve yolu yazdırmaz", async () => {
  const path = resolve("README.md");
  const result = spawnSync(
    process.execPath,
    [entry, "run", "--document=" + path, "document"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  const job = JSON.parse(result.stdout);
  assert.equal(job.status, "completed");
  assert.equal(job.results[0].sha256.length, 64);
  assert.equal(result.stdout.includes("README.md"), false);
  await assert.rejects(approvedDocument("README.md"));
  await assert.rejects(approvedDocument(entry));
});
test("İzinsiz eylem, ek alan ve keyfî komut engellenir", async () => {
  const jobs = session(new Set());
  try {
    for (const step of [
      { action: "calculator" },
      { action: "shell" },
      { action: "observe", target: "file" },
      { action: "wait", ms: -1 },
    ])
      await assert.rejects(jobs.call("talon_run_task", { steps: [step] }));
    await assert.rejects(jobs.call("talon_screen"));
    const dry = await jobs.call("talon_run_task", {
      steps: [{ action: "calculator" }],
      preview: true,
    });
    assert.deepEqual(dry.denied, ["calculator"]);
    assert.equal((await jobs.call("talon_tasks")).length, 0);
  } finally {
    jobs.close();
  }
});
test(
  "MCP oturum, araç keşfi, görev kimliği, iptal ve kapanış",
  { timeout: 10000 },
  async () => {
    const child = spawn(process.execPath, [entry, "serve"], {
      windowsHide: true,
    });
    const stream = createInterface({ input: child.stdout });
    const lines = stream[Symbol.asyncIterator]();
    let serial = 0;
    const send = (method, params = {}, id) =>
      child.stdin.write(
        JSON.stringify({ method, params, jsonrpc: "2.0", id }) + "\n",
      );
    async function ask(method, params) {
      send(method, params, ++serial);
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, serial);
      return reply;
    }
    async function call(name, args = {}) {
      const { result } = await ask("tools/call", { name, arguments: args });
      assert.ok(!result.isError);
      return JSON.parse(result.content[0].text);
    }
    try {
      assert.ok((await ask("tools/list")).error);
      const init = await ask("initialize", {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "test", version: "1" },
        capabilities: {},
      });
      assert.equal(init.result.protocolVersion, "2025-06-18");
      send("notifications/initialized");
      const tools = (await ask("tools/list")).result.tools;
      assert.equal(tools.length, 5);
      assert.ok(tools.every((t) => t.inputSchema.type === "object"));
      assert.equal((await call("talon_observe")).platform, process.platform);
      assert.ok((await ask("tools/call", { name: "talon_screen" })).error);
      const job = await call("talon_run_task", {
        steps: [{ action: "wait", ms: 6000 }, { action: "observe" }],
      });
      assert.equal((await call("talon_tasks"))[0].id, job.id);
      assert.equal(
        (await call("talon_stop", { id: job.id })).status,
        "cancelled",
      );
      const state = await call("talon_task_status", { id: job.id });
      assert.equal(state.at, 0);
      assert.equal(state.status, "cancelled");
      const exit = once(child, "exit");
      child.stdin.end();
      assert.equal((await exit)[0], 0);
    } finally {
      stream.close();
      if (child.exitCode === null) child.kill();
    }
  },
);
