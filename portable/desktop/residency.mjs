import { execFile } from "node:child_process";
import { promisify } from "node:util";
const MiB = 1048576;
export async function gpuMemory(signal) {
  if (process.platform === "darwin" && process.arch === "arm64")
    return { free: freemem(), shared: true };
  if (process.platform !== "linux") return;
  const options = [];
  const cards = await readdir("/sys/class/drm").catch(() => []);
  for (const card of cards.filter((n) => /^card\d+$/.test(n)).slice(0, 16)) {
    const read = async (path) =>
      Number(
        await readFile(
          "/sys/class/drm/" + card + "/device/mem_info_vram_" + path,
          "utf8",
        ).catch(() => "NaN"),
      );
    const free = (await read("total")) - (await read("used"));
    if (Number.isSafeInteger(free) && free >= 0) options.push(free);
  }
  const result = await promisify(execFile)(
    "/usr/bin/nvidia-smi",
    ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
    { signal, timeout: 1800, maxBuffer: 8192 },
  ).catch(() => null);
  for (const row of result?.stdout?.trim().split(/\r?\n/) ?? [])
    if (/^\d+$/.test(row.trim())) options.push(Number(row) * MiB);
  signal.throwIfAborted();
  if (options.length) return { free: Math.max(...options), shared: false };
}
export function fit(size, ram, gpu, choose) {
  if (!size) return choose("Boyut bilinmiyor", "Unknown size");
  const needed = size * 1.25 + 512 * MiB;
  if (gpu?.free >= needed)
    return gpu.shared ? choose("Birleşik bellek", "Unified memory") : "GPU";
  if (ram >= needed)
    return choose("RAM yeterli görünüyor", "Likely fits in RAM");
  return choose("Boş bellek yetersiz olabilir", "May exceed free memory");
}
import { freemem, totalmem } from "node:os";
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
async function stats(power, choose) {
  const rows = [
    Math.floor(freemem() / 1048576) +
      " / " +
      Math.floor(totalmem() / 1048576) +
      " MiB RAM",
    power.isOnBatteryPower()
      ? choose(
          "Pil · hafif model önerilir",
          "On battery · prefer a smaller model",
        )
      : choose("Şebeke", "AC"),
  ];
  if (process.platform === "darwin")
    rows.push("Thermal · " + power.getCurrentThermalState());
  if (process.platform === "linux") {
    const zones = await readdir("/sys/class/thermal").catch(() => []);
    for (const zone of zones
      .filter((x) => /^thermal_zone\d+$/.test(x))
      .slice(0, 12)) {
      const read = (file) =>
        readFile("/sys/class/thermal/" + zone + "/" + file, "utf8").catch(
          () => "",
        );
      const raw = await read("temp"),
        name = (await read("type")).trim();
      if (raw.trim() && Number.isFinite(Number(raw)))
        rows.push(name + " · " + (Number(raw) / 1000).toFixed(1) + " °C");
    }
  }
  return rows.join("\n");
}
export async function residency(
  req,
  { signal, choose, confirm, power },
  send = fetch,
) {
  async function api(path, body) {
    const res = await send("http://127.0.0.1:11434/api/" + path, {
      redirect: "error",
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(body ? 60000 : 5000),
      ]),
      ...(body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    if (!res.ok || !res.body) throw Error("model");
    let bytes = 0;
    const chunks = [];
    for await (const chunk of res.body) {
      if ((bytes += chunk.byteLength) > 1048576) throw Error("model");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  const models = async (path) =>
    z
      .object({
        models: z
          .array(
            z.object({
              name: z.string().max(160),
              size: z.number().int().nonnegative().optional(),
              remote_host: z.string().optional(),
              remote_model: z.string().optional(),
            }),
          )
          .max(1000),
      })
      .parse(await api(path))
      .models.filter(
        (m) => !m.remote_host && !m.remote_model && !/cloud/i.test(m.name),
      );
  const list = async (path) => (await models(path)).map((m) => m.name);
  if (req.action === "power") {
    const gpu = await gpuMemory(signal),
      ram = freemem();
    const rows = [
      await stats(power, choose),
      gpu
        ? (gpu.shared
            ? choose("Birleşik bellek", "Unified memory")
            : choose("En yüksek boş VRAM", "Largest free VRAM")) +
          " · " +
          Math.floor(gpu.free / MiB) +
          " MiB"
        : choose("VRAM ölçülemedi", "VRAM unavailable"),
    ];
    const local = await models("tags").catch(() => null);
    signal.throwIfAborted();
    if (!local)
      rows.push(
        choose(
          "Yerel Ollama listesine erişilemedi.",
          "Local Ollama list unavailable.",
        ),
      );
    else if (local.length)
      rows.push(
        choose(
          "Yaklaşık gereksinim = dosya × 1,25 + 512 MiB. Uzun bağlam ek bellek ister.",
          "Estimated memory = file × 1.25 + 512 MiB. Long contexts need more.",
        ),
        ...local.map((m) => m.name + " · " + fit(m.size, ram, gpu, choose)),
      );
    return rows.join("\n");
  }

  if (req.action === "resident")
    return (
      (await list("ps")).join("\n") ||
      choose("Yüklü model yok.", "No models in memory.")
    );
  const load = req.action === "load";
  if (
    !["load", "unload"].includes(req.action) ||
    !(await list(load ? "tags" : "ps")).includes(req.model)
  )
    throw Error("model");
  await confirm(
    (load
      ? choose("10 dakika bellekte tut?", "Keep in memory for 10 minutes?")
      : choose("Bellekten çıkar?", "Unload from memory?")) +
      "\nOllama · " +
      req.model,
  );
  signal.throwIfAborted();
  const result = await api("generate", {
    model: req.model,
    stream: false,
    keep_alive: load ? "10m" : 0,
  });
  if (result.done !== true || (await list("ps")).includes(req.model) !== load)
    throw Error("model");
  return (
    (load
      ? choose("Bellekte", "In memory")
      : choose("Boşaltıldı", "Unloaded")) +
    " · " +
    req.model
  );
}
