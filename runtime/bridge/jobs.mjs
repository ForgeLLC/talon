import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID, createHash } from "node:crypto";
import { open, realpath, lstat } from "node:fs/promises";
import { isAbsolute, normalize } from "node:path";
import { observe, launch, screenshot } from "./platform.mjs";

const noArgs = z.strictObject({});
const id = z.strictObject({ id: z.uuid() });
const step = z.union([
  z.strictObject({
    action: z.enum(["observe", "calculator", "editor", "document"]),
  }),
  z.strictObject({
    action: z.literal("wait"),
    ms: z.number().int().min(1).max(30000),
  }),
]);
const definitions = {
  talon_observe: [
    "İşletim sistemi, boş RAM, yerel araçlar ve izinleri oku. Ekran görüntüsü içermez.",
    noArgs,
  ],
  talon_run_task: [
    "Sıralı yerel görev başlat. Kimlik döner. Prova eylem yapmaz. Uygulamalar ve belge için başlangıç izni gerekir.",
    z.strictObject({
      steps: z.array(step).min(1).max(12),
      preview: z.boolean().optional(),
    }),
  ],
  talon_task_status: ["Bu oturumdaki tek görevin sonucunu getir.", id],
  talon_tasks: ["Bu oturumdaki son görevleri listele.", noArgs],
  talon_stop: ["Bekleyen adımları durdur. Açılmış uygulama kapanmaz.", id],
  talon_screen: [
    "Her çağrıda masaüstünde kullanıcı onayıyla tek kare al.",
    noArgs,
  ],
};
export function available(scopes) {
  return Object.entries(definitions)
    .filter(([name]) => name !== "talon_screen" || scopes.has("screen"))
    .map(([name, [description, schema]]) => ({
      name,
      description,
      inputSchema: z.toJSONSchema(schema, { target: "draft-7" }),
    }));
}
export async function approvedDocument(path) {
  if (
    !isAbsolute(path) ||
    /^[\\/]{2}|[\u0000-\u001f]/.test(path) ||
    !/\.(txt|md|csv)$/i.test(path) ||
    path.slice(2).includes(":")
  )
    throw Error();
  const canonical = await realpath(path);
  if (canonical !== normalize(path) || canonical.startsWith("\\\\"))
    throw Error();
  const meta = await lstat(canonical, { bigint: true });
  if (!meta.isFile() || meta.size > 16777216n || meta.nlink !== 1n)
    throw Error();
  return async (signal) => {
    const file = await open(canonical, "r");
    try {
      const info = await file.stat({ bigint: true });
      if (
        info.dev !== meta.dev ||
        info.ino !== meta.ino ||
        info.size > 16777216n ||
        !info.isFile()
      )
        throw Error();
      let bytes = 0,
        lines = 0,
        last = 10;
      const hash = createHash("sha256");
      for await (const data of file.createReadStream({
        autoClose: false,
        signal,
      })) {
        bytes += data.length;
        if (bytes > 16777216) throw Error();
        last = data.at(-1);
        for (const c of data) if (c === 10) lines++;
        hash.update(data);
      }
      const after = await file.stat({ bigint: true });
      if (info.mtimeNs !== after.mtimeNs || BigInt(bytes) !== info.size)
        throw Error();
      return {
        bytes,
        lines: lines + Number(last !== 10),
        sha256: hash.digest("hex"),
      };
    } finally {
      await file.close();
    }
  };
}
export function session(scopes, inspect) {
  const jobs = new Map();
  let camera,
    lastStart = 0;
  const publicState = ({ id, status, at, total, results }) => ({
    id,
    status,
    at,
    total,
    results: [...results],
  });
  const active = (j) => j.status === "running";
  const stop = (j) => {
    if (active(j)) {
      j.status = "cancelled";
      j.controller.abort();
    }
  };
  async function run(job, steps) {
    const signal = AbortSignal.any([
      job.controller.signal,
      AbortSignal.timeout(90000),
    ]);
    try {
      for (const s of steps) {
        signal.throwIfAborted();
        const value =
          s.action === "wait"
            ? await delay(s.ms, { waited: s.ms }, { signal })
            : s.action === "observe"
              ? await observe(scopes)
              : s.action === "document"
                ? await inspect(signal)
                : await launch(s.action, signal);
        signal.throwIfAborted();
        job.results.push(value);
        job.at++;
      }
      job.status = "completed";
    } catch {
      if (active(job)) job.status = signal.aborted ? "timeout" : "failed";
    }
  }
  async function call(name, params = {}, abort) {
    if (!Object.hasOwn(definitions, name)) throw Error();
    const input = definitions[name][1].parse(params);
    if (name === "talon_observe") return observe(scopes);
    if (name === "talon_screen") {
      if (!scopes.has("screen") || camera) throw Error();
      camera = new AbortController();
      try {
        return await screenshot(
          abort ? AbortSignal.any([camera.signal, abort]) : camera.signal,
        );
      } finally {
        camera = undefined;
      }
    }
    if (name === "talon_tasks") return [...jobs.values()].map(publicState);
    if (name === "talon_run_task") {
      const denied = input.steps
        .filter(
          (s) =>
            !["wait", "observe"].includes(s.action) && !scopes.has(s.action),
        )
        .map((s) => s.action);
      if (input.preview) return { steps: input.steps, denied };
      if (
        denied.length ||
        input.steps.filter((s) => ["editor", "calculator"].includes(s.action))
          .length > 2 ||
        [...jobs.values()].some(active) ||
        Date.now() - lastStart < 500
      )
        throw Error();
      lastStart = Date.now();
      if (jobs.size >= 32) jobs.delete(jobs.keys().next().value);
      const job = {
        id: randomUUID(),
        status: "running",
        at: 0,
        total: input.steps.length,
        results: [],
        controller: new AbortController(),
      };
      jobs.set(job.id, job);
      job.done = run(job, input.steps);
      return publicState(job);
    }
    const job = jobs.get(input.id);
    if (!job) throw Error();
    if (name === "talon_stop") stop(job);
    return publicState(job);
  }
  return {
    call,
    close() {
      camera?.abort();
      for (const job of jobs.values()) stop(job);
    },
    async wait(id) {
      const job = jobs.get(id);
      await job.done;
      return publicState(job);
    },
  };
}
