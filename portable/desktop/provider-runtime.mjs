import { reviewVision } from "./provider-drafts.mjs";
import { drafts, reviewed, clearFailure } from "./provider-drafts.mjs";
export {
  clearFailure,
  rememberFailure,
  beforeProviderDispatch,
} from "./provider-drafts.mjs";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { providerRequest } from "./provider";
import { receiptFetch } from "./receipts-store.mjs";
const record = z.strictObject({
  month: z.string(),
  spent: z.number().finite().nonnegative(),
  attempts: z.number().int().nonnegative(),
  last: z.string(),
  time: z.number().int(),
  tokenCost: z.number().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  remaining: z.number().optional(),
  reset: z.string().optional(),
});
const id = (p) =>
  createHash("sha256")
    .update(JSON.stringify([p.protocol, p.url, p.model]))
    .digest("hex");
const location = (home, p, ext) => join(home, "provider-" + id(p) + "." + ext);
const find = (p, studio) => studio.profiles.find((x) => id(x.target) === id(p));
const local = (p) =>
  ["127.0.0.1", "[::1]", "localhost"].includes(new URL(p.url).hostname);
function permitted(p, { signal, studio }) {
  signal.throwIfAborted();
  if (studio.offline && !local(p)) throw Error("offline");
}
async function get(path) {
  try {
    return await readFile(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw Error("store");
  }
}
async function save(path, bytes) {
  const temp = path + "." + randomUUID();
  try {
    await writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } catch {
    throw Error("store");
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}
function secure(storage) {
  try {
    return (
      storage.isEncryptionAvailable() &&
      !(
        process.platform === "linux" &&
        (!storage.getSelectedStorageBackend ||
          ["basic_text", "unknown"].includes(
            storage.getSelectedStorageBackend(),
          ))
      )
    );
  } catch {
    return false;
  }
}
async function stored(p, { home, safeStorage }) {
  const bytes = await get(location(home, p, "secret"));
  if (!bytes) return "";
  if (!secure(safeStorage)) throw Error("vault");
  try {
    return safeStorage.decryptString(bytes);
  } catch {
    throw Error("vault");
  }
}
async function usage(p, home) {
  const month = new Date().toISOString().slice(0, 7);
  const raw = await get(location(home, p, "usage"));
  if (raw) {
    const current = record.parse(JSON.parse(raw.toString()));
    if (current.month === month) return current;
  }
  return { month, attempts: 0, spent: 0, last: "", time: 0 };
}
export async function reserveCall(p, kind, ctx) {
  permitted(p, ctx);
  const setting = find(p, ctx.studio);
  if (!setting) return;
  const prices = ctx.studio.profiles
    .filter((item) => id(item.target) === id(p))
    .map((item) => item.price)
    .filter(Boolean);
  const perCall = Math.max(0, ...prices.map((price) => price.perCall));
  const limit = Math.min(
    ...prices.map((price) => price.limit).filter((n) => n > 0),
  );
  const current = await usage(p, ctx.home);
  const spent = Number(
    (current.spent + Math.ceil(perCall * 1000000) / 1000000).toFixed(6),
  );
  if (
    (limit > 0 && spent > limit) ||
    (limit > 0 && (current.tokenCost ?? 0) >= limit)
  )
    throw Error("budget");
  await save(
    location(ctx.home, p, "usage"),
    JSON.stringify({
      ...current,
      spent,
      attempts: current.attempts + 1,
      last: kind,
      time: Date.now(),
    }),
  );
  permitted(p, ctx);
}
export async function routeProvider(req, ctx) {
  if (reviewed(req)) {
    permitted(req.target, ctx);
    return req;
  }
  if (req.type === "chat") clearFailure();
  const route = ctx.studio.routes[req.type];
  const target = route
    ? ctx.studio.profiles.find((p) => p.label === route)?.target
    : req.target;
  if (!target) throw Error("invalid");
  permitted(target, ctx);
  const explicit = id(target) === id(req.target) ? req.key : "";
  return {
    ...req,
    target,
    key:
      explicit || (find(target, ctx.studio) ? await stored(target, ctx) : ""),
  };
}
async function readBytes(response, max, signal) {
  if (!response.body) throw Error("empty");
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    signal.throwIfAborted();
    bytes += part.length;
    if (bytes > max) throw Error("size");
    chunks.push(part);
  }
  if (!bytes) throw Error("empty");
  return Buffer.concat(chunks);
}
export async function provider(raw, ctx, post = fetch) {
  try {
    return await invokeProvider(raw, ctx, post);
  } catch (error) {
    if (
      raw.action !== "speak" ||
      ![
        "remote",
        "network",
        "timeout",
        "quota",
        "endpoint",
        "audio",
        "auth",
      ].includes(error.message) ||
      ctx.signal.aborted
    )
      throw error;
    const { studio } = ctx,
      findRoute = (name) =>
        studio.profiles.find((p) => p.label === studio.routes[name])?.target;
    const primary = findRoute("tts"),
      alternate = findRoute("ttsBackup");
    if (!primary || !alternate || id(primary) === id(alternate)) throw error;
    permitted(alternate, ctx);
    await ctx.confirm(
      ctx.choose(
        "Seslendirme başarısız oldu. İlk istek ücretlendirilebilir. Yedek modeli incele?",
        "Speech synthesis failed. The first request may be billed. Review the fallback model?",
      ) +
        "\n" +
        alternate.url +
        " · " +
        alternate.model,
    );
    ctx.signal.throwIfAborted();
    return invokeProvider(
      raw,
      {
        ...ctx,
        studio: {
          ...studio,
          routes: { ...studio.routes, tts: studio.routes.ttsBackup },
        },
      },
      post,
    );
  }
}
async function invokeProvider(raw, ctx, post = fetch) {
  const req = providerRequest.parse(raw);
  if (
    [
      "summarize",
      "translate",
      "proofread",
      "drafts",
      "enqueue",
      "sendDraft",
      "deleteDraft",
      "openDraft",
      "fallback",
    ].includes(req.action)
  )
    return drafts(req, ctx, { id, get, save, secure, stored, find, permitted });
  const { home, studio, signal, choose, confirm, safeStorage } = ctx;
  const tts = req.action === "speak";
  const p = tts
    ? studio.profiles.find((x) => x.label === studio.routes.tts)?.target
    : req.target;
  if (!p || !find(p, studio)) throw Error("invalid");
  const path = location(home, p, "secret");
  if (req.action === "inspect") {
    const { month, ...u } = await usage(p, home);
    return JSON.stringify({
      ...u,
      vault: secure(safeStorage),
      saved: !!(await get(path)),
    });
  }
  if (["store", "remove"].includes(req.action)) {
    await confirm(
      (req.action === "store"
        ? choose(
            "Anahtarı sistem kasasıyla koruyarak kaydet veya değiştir?",
            "Save or replace the key using system encryption?",
          )
        : choose("Kayıtlı anahtar silinsin mi?", "Remove the saved key?")) +
        "\n" +
        p.url +
        " · " +
        p.model,
    );
    signal.throwIfAborted();
    if (req.action === "remove") {
      await rm(path, { force: true });
      return "";
    }
    if (!secure(safeStorage)) throw Error("vault");
    await save(path, safeStorage.encryptString(req.key));
    return "";
  }
  permitted(p, ctx);
  const url = new URL(p.url);
  const auth = await stored(p, ctx);
  if (!auth && !local(p)) throw Error("key");
  const headers = { "content-type": "application/json" };
  const body = { model: p.model };
  if (tts) {
    if (!["openai", "compatible"].includes(p.protocol)) throw Error("invalid");
    if (!url.pathname.endsWith("/audio/speech"))
      url.pathname = url.pathname.replace(/\/$/, "") + "/audio/speech";
    Object.assign(body, {
      input: req.text,
      voice: studio.speaker,
      response_format: "mp3",
    });
    if (auth) headers.authorization = "Bearer " + auth;
  } else {
    const base = url.pathname.replace(/\/$/, "");
    if (p.protocol === "google") {
      url.pathname =
        base +
        "/models/" +
        encodeURIComponent(p.model.replace(/^models\//, "")) +
        ":generateContent";
      headers["x-goog-api-key"] = auth;
      delete body.model;
      Object.assign(body, {
        contents: [{ parts: [{ text: "Reply OK" }] }],
        generationConfig: { maxOutputTokens: 32 },
      });
    } else {
      if (p.protocol === "anthropic") {
        headers["x-api-key"] = auth;
        headers["anthropic-version"] = "2023-06-01";
      } else headers.authorization = "Bearer " + (auth || "local");
      url.pathname =
        base +
        {
          openai: "/responses",
          compatible: "/chat/completions",
          anthropic: "/messages",
        }[p.protocol];
      Object.assign(
        body,
        p.protocol === "openai"
          ? { input: "Reply OK", max_output_tokens: 32 }
          : {
              messages: [{ role: "user", content: "Reply OK" }],
              max_tokens: 32,
            },
      );
    }
  }
  await confirm(
    (tts
      ? choose(
          "Seslendirme için bu metni gönder?",
          "Send this text for speech synthesis?",
        )
      : choose(
          "Ücretli olabilecek kısa model testi yapılsın mı?",
          "Run a short model test that may incur a charge?",
        )) +
      "\n" +
      url.href +
      " · " +
      p.model +
      "\n\n" +
      (tts ? req.text : "Reply OK"),
  );
  await reserveCall(p, req.action, ctx);
  const start = Date.now();
  const timeout = AbortSignal.any([
    signal,
    AbortSignal.timeout(tts ? 60000 : 30000),
  ]);
  try {
    const response = await providerFetch(
      p,
      auth,
      ctx,
      req.action,
      post,
    )(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: timeout,
      credentials: "omit",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error(
        [401, 403].includes(response.status)
          ? "auth"
          : response.status === 429
            ? "quota"
            : response.status === 404
              ? "endpoint"
              : "remote",
      );
    }
    const bytes = await readBytes(response, tts ? 12582912 : 262144, timeout);
    if (tts) {
      if (
        bytes.toString("ascii", 0, 3) !== "ID3" &&
        !(bytes[0] === 255 && (bytes[1] & 224) === 224)
      )
        throw Error("audio");
      return bytes.toString("base64");
    }
    const data = JSON.parse(bytes.toString());
    await recordTokens(p, data.usage ?? data.usageMetadata, ctx);
    const text =
      data?.choices?.[0]?.message?.content ??
      data?.output?.find((m) => m.type === "message")?.content?.[0]?.text ??
      data?.content?.[0]?.text ??
      data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== "string" || !text.trim()) throw Error("format");
    return Date.now() - start + " ms";
  } catch (e) {
    if (signal.aborted) throw Error("cancelled");
    if (timeout.aborted) throw Error("timeout");
    const code = e.cause?.code ?? "";
    if (["EAI_AGAIN", "ENOTFOUND"].includes(code)) throw Error("dns");
    if (/SSL|TLS|CERT/.test(code)) throw Error("tls");
    if (
      ["remote", "endpoint", "quota", "auth", "audio", "format"].includes(
        e.message,
      )
    )
      throw e;
    throw Error("network");
  }
}

export async function recordTokens(p, tokens, ctx) {
  if (!tokens || !find(p, ctx.studio)) return;
  const input =
      tokens.inputTokens ??
      tokens.input_tokens ??
      tokens.prompt_tokens ??
      tokens.promptTokenCount,
    output =
      tokens.outputTokens ??
      tokens.output_tokens ??
      tokens.completion_tokens ??
      tokens.candidatesTokenCount;
  if (
    !Number.isSafeInteger(input) ||
    input < 0 ||
    !Number.isSafeInteger(output) ||
    output < 0
  )
    return;
  try {
    const current = await usage(p, ctx.home);
    await save(
      location(ctx.home, p, "usage"),
      JSON.stringify({
        ...current,
        tokenCost:
          (current.tokenCost ?? 0) +
          (input * (find(p, ctx.studio).price?.inputRate ?? 0) +
            output * (find(p, ctx.studio).price?.outputRate ?? 0)) /
            1000000,
        inputTokens: (current.inputTokens ?? 0) + input,
        outputTokens: (current.outputTokens ?? 0) + output,
      }),
    );
  } catch {
    /* A completed request must not be retried because metrics could not be saved. */
  }
}
export function providerFetch(
  p,
  _key,
  ctx,
  kind,
  send = receiptFetch(ctx.home, ctx.studio, kind),
) {
  return async (input, init) => {
    permitted(p, ctx);
    const url = new URL(input?.url ?? input);
    if (url.origin !== new URL(p.url).origin) throw Error("endpoint");
    const res = await send(input, { ...init, redirect: "error" });
    if (find(p, ctx.studio)) {
      try {
        const value = res.headers.get("x-ratelimit-remaining-requests"),
          reset = res.headers.get("x-ratelimit-reset-requests");
        const current = await usage(p, ctx.home);
        await save(
          location(ctx.home, p, "usage"),
          JSON.stringify({
            ...current,
            remaining: /^\d{1,12}$/.test(value ?? "")
              ? Number(value)
              : undefined,
            reset:
              /^(?:\d{1,12}(?:\.\d{1,6})?(?:ms|s|m|h|d)){1,5}$|^\d{1,12}$/.test(
                (reset ?? "").slice(0, 49),
              ) && reset.length <= 48
                ? reset
                : undefined,
          }),
        );
      } catch {
        /* Rate limit headers are optional. */
      }
    }
    return res;
  };
}
export { secure, stored, save, location };

const sharedImage = Symbol("reviewedImage");
export function reviewedImage(req) {
  return req[sharedImage];
}
export async function visionBackup(req, image, ctx) {
  const next = ctx.studio.profiles.find(
    (x) => x.label === ctx.studio.routes.visionBackup,
  )?.target;
  if (
    req.type !== "vision" ||
    reviewed(req) ||
    !image ||
    image.id !== req.frame ||
    image.expires < Date.now() ||
    !next ||
    id(next) === id(req.target)
  )
    throw Error("chat");
  permitted(next, ctx);
  await ctx.confirm(
    ctx.choose(
      "Görüntü isteği başarısız. İlk istek ücretli olabilir. Aynı görüntü için yedek modeli incele?",
      "Vision failed. The first request may be billed. Review a fallback for the same image?",
    ) +
      "\n" +
      next.url +
      " · " +
      next.model,
  );
  permitted(next, ctx);
  if (image.expires < Date.now()) throw Error("screen");
  return ctx.run(
    reviewVision(
      {
        type: "vision",
        frame: req.frame,
        text: req.text,
        target: next,
        key: await stored(next, ctx),
        [sharedImage]: image,
      },
      image.expires,
    ),
    ctx.signal,
  );
}
