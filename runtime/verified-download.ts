import { join, basename } from "node:path";
import { createHash, createPublicKey, verify } from "node:crypto";
import { open, link, lstat, unlink } from "node:fs/promises";
import { request } from "node:https";
import { lookup } from "node:dns/promises";
import { isIPv4, BlockList } from "node:net";
import { z } from "zod";

export const parameters = z.object({
  manifest: z.string().max(4096),
  signature: z.string().max(100).base64(),
  key: z.string().max(500).startsWith("-----BEGIN PUBLIC KEY-----"),
  channel: z.enum(["model", "stable", "preview"]),
});
const file = z.object({
  channel: z.enum(["model", "stable", "preview"]),
  url: z.url().max(2048),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z
    .number()
    .int()
    .min(1)
    .max(64 * 1024 ** 3),
  name: z.string().regex(/^[A-Za-z0-9_-]{1,80}\.(gguf|safetensors|bin|zip)$/),
});
const restricted = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  restricted.addSubnet(address, prefix);
async function sizeOf(path: string) {
  const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (!stat) return -1;
  if (!stat.isFile() || stat.nlink !== 1) throw Error();
  return stat.size;
}
async function hashFile(path: string, signal?: AbortSignal) {
  const hash = createHash("sha256");
  const handle = await open(path, "r");
  try {
    for await (const part of handle.createReadStream({
      autoClose: false,
      signal,
    }))
      hash.update(part);
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}
export async function downloadVerified(
  payload: string,
  root: string,
  signal?: AbortSignal,
  onRequest?: (url: string) => Promise<void>,
) {
  signal?.throwIfAborted();
  const { manifest, signature, key, channel } = parameters.parse(
    JSON.parse(payload),
  );
  const pub = createPublicKey(key);
  if (
    pub.asymmetricKeyType !== "ed25519" ||
    !verify(null, Buffer.from(manifest), pub, Buffer.from(signature, "base64"))
  )
    return { error: "İmza geçersiz. İndirme engellendi." };
  const f = file.parse(JSON.parse(manifest));
  const url = new URL(f.url);
  if (
    channel !== f.channel ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    (channel !== "model") !== f.name.endsWith(".zip")
  )
    return { error: "Kanal, adres veya dosya türü desteklenmiyor." };
  const target = join(root, f.sha256 + "-" + f.name);
  const temp = target + ".part";
  if ((await sizeOf(target)) >= 0)
    return (await hashFile(target, signal)) === f.sha256
      ? { name: basename(target) }
      : { error: "Mevcut dosya bütünlük kontrolünü geçemedi." };
  const existing = await sizeOf(temp);
  const offset = Math.max(existing, 0);
  if (offset < f.size) {
    const { address } = await lookup(url.hostname, { family: 4 });
    if (!isIPv4(address) || restricted.check(address)) throw Error();
    signal?.throwIfAborted();
    await onRequest?.(url.href);
    const response = await new Promise<import("node:http").IncomingMessage>(
      (resolve, reject) => {
        const req = request(
          {
            signal,
            hostname: address,
            servername: url.hostname,
            headers: {
              Host: url.host,
              "Accept-Encoding": "identity",
              ...(offset ? { Range: "bytes=" + offset + "-" } : {}),
            },
            path: url.pathname,
            agent: false,
          },
          resolve,
        );
        req.setTimeout(30000, () => req.destroy(Error()));
        req.once("error", reject);
        req.end();
      },
    );
    if (
      response.statusCode !== 200 &&
      (response.statusCode !== 206 ||
        response.headers["content-range"] !==
          "bytes " + offset + "-" + (f.size - 1) + "/" + f.size)
    ) {
      response.destroy();
      return {
        error: "Sunucu dosyayı sağlamadı. Yönlendirmesiz HTTPS adresi gerekli.",
      };
    }
    let received = response.statusCode === 206 ? offset : 0;
    const out = await open(temp, existing < 0 ? "wx" : received ? "a" : "w");
    try {
      for await (const chunk of response) {
        signal?.throwIfAborted();
        received += chunk.length;
        if (received > f.size) throw Error();
        await out.writeFile(chunk);
      }
    } finally {
      await out.close();
    }
    if (received !== f.size) throw Error();
  }
  if (
    (await sizeOf(temp)) !== f.size ||
    (await hashFile(temp, signal)) !== f.sha256
  ) {
    await unlink(temp);
    return { error: "SHA-256 eşleşmedi. Geçici dosya silindi." };
  }
  signal?.throwIfAborted();
  await link(temp, target);
  await unlink(temp);
  return { name: basename(target) };
}
