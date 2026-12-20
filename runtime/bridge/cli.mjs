import { z } from "zod";
import { session, available, approvedDocument } from "./jobs.mjs";
const failure =
  "İşlem yapılamadı. Komutu, yerel izinleri ve etkin görevi kontrol et.";
const message = z.strictObject({
  jsonrpc: z.literal("2.0"),
  method: z.string().max(90),
  id: z.union([z.string().max(128), z.number().int()]).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const toolsCall = z.strictObject({
  name: z.string().max(64),
  arguments: z.record(z.string(), z.unknown()).optional(),
  _meta: z.unknown().optional(),
});
const protocols = ["2025-06-18", "2025-03-26", "2024-11-05"];
function print(value) {
  return process.stdout.write(JSON.stringify(value) + "\n");
}
function error(id, code, text) {
  print({ jsonrpc: "2.0", id, error: { code, message: text } });
}
async function serve(jobs, scopes) {
  let phase = 0,
    pending = "",
    count = 0,
    at = Date.now();
  const calls = new Map();
  async function handle(line) {
    let input;
    try {
      input = JSON.parse(line);
    } catch {
      return error(null, -32700, "Geçersiz JSON.");
    }
    const data = message.safeParse(input);
    if (!data.success) return error(null, -32600, "Geçersiz mesaj.");
    const { id, method, params = {} } = data.data;
    if (id === undefined) {
      if (method === "notifications/initialized" && phase === 1) phase = 2;
      if (method === "notifications/cancelled")
        calls.get(params.requestId)?.abort();
      return;
    }
    const answer = (result) => print({ jsonrpc: "2.0", id, result });
    if (method === "ping") return answer({});
    if (
      method === "initialize" &&
      phase === 0 &&
      typeof params.protocolVersion === "string"
    ) {
      phase = 1;
      return answer({
        protocolVersion: protocols.includes(params.protocolVersion)
          ? params.protocolVersion
          : protocols[0],
        capabilities: { tools: {} },
        serverInfo: { name: "talon-local", version: "1.0.0" },
      });
    }
    if (phase !== 2) return error(id, -32600, "Oturum hazır değil.");
    if (method === "tools/list") return answer({ tools: available(scopes) });
    if (method !== "tools/call") return error(id, -32601, "Yöntem bulunamadı.");
    const valid = toolsCall.safeParse(params);
    if (
      !valid.success ||
      calls.has(id) ||
      calls.size >= 8 ||
      !available(scopes).some((t) => t.name === params.name)
    )
      return error(id, -32602, "Araç veya girdi geçersiz.");
    const controller = new AbortController();
    calls.set(id, controller);
    try {
      const output = await jobs.call(
        params.name,
        params.arguments,
        controller.signal,
      );
      if (!controller.signal.aborted)
        answer({
          content: [
            output.type === "image"
              ? output
              : { type: "text", text: JSON.stringify(output) },
          ],
        });
    } catch {
      if (!controller.signal.aborted)
        answer({ isError: true, content: [{ type: "text", text: failure }] });
    } finally {
      calls.delete(id);
    }
  }
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    pending += chunk;
    let index;
    while ((index = pending.indexOf("\n")) >= 0) {
      if (Date.now() - at >= 1000) {
        count = 0;
        at = Date.now();
      }
      if (++count > 100 || index > 32768) throw Error();
      const line = pending.slice(0, index).trim();
      pending = pending.slice(index + 1);
      if (line) void handle(line).catch(() => error(null, -32603, failure));
    }
    if (pending.length > 32768) throw Error();
  }
}
async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (!mode || mode === "--help") {
    console.log(
      "Talon · observe | serve | run | preview | screen\nİzinler --allow=calculator,editor,screen --document=dosya\nAdımlar observe calculator editor document wait=500",
    );
    return;
  }
  const scopes = new Set(),
    steps = [];
  let inspect;
  for (const item of args) {
    if (item.startsWith("--allow=")) {
      for (const value of item.slice(8).split(","))
        scopes.add(z.enum(["calculator", "editor", "screen"]).parse(value));
    } else if (item.startsWith("--document=")) {
      if (inspect) throw Error();
      inspect = await approvedDocument(item.slice(11));
      scopes.add("document");
    } else
      steps.push(
        /^wait=\d{1,5}$/.test(item)
          ? { action: "wait", ms: Number(item.slice(5)) }
          : { action: item },
      );
  }
  const jobs = session(scopes, inspect);
  process.once("SIGINT", () => {
    jobs.close();
    process.stdin.destroy();
    process.exitCode = 130;
  });
  try {
    if (["run", "preview"].includes(mode)) {
      const result = await jobs.call("talon_run_task", {
        steps,
        preview: mode === "preview",
      });
      const final = result.id ? await jobs.wait(result.id) : result;
      print(final);
      if (result.id && final.status !== "completed") process.exitCode = 1;
    } else if (steps.length) throw Error();
    else if (mode === "serve") await serve(jobs, scopes);
    else if (mode === "observe" || mode === "screen")
      print(await jobs.call("talon_" + mode));
    else throw Error();
  } finally {
    jobs.close();
  }
}
main().catch(() => {
  console.error(failure);
  process.exitCode = 1;
});
