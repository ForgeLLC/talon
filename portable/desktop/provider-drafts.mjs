import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { draftInfo } from "./provider";
const encryptedData = z
  .array(
    draftInfo.extend({
      text: z.string().min(1).max(6000),
      binding: z.string().length(64),
    }),
  )
  .max(25);
const internal = Symbol("reviewed");
const commit = Symbol("commit");
export async function beforeProviderDispatch(req) {
  if (req[commit]) await req[commit]();
}
export const reviewed = (req) => req[internal] === true;
let ticket;
const digest = (...data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
export function clearFailure() {
  ticket = undefined;
}
export function rememberFailure(req, ctx) {
  clearFailure();
  if (req.type !== "chat" || reviewed(req) || ctx.signal.aborted) return;
  const next = ctx.studio.profiles.find(
    (p) => p.label === ctx.studio.routes.fallback,
  );
  if (!next) return;
  ticket = {
    expires: Date.now() + 120000,
    text: digest(req.text.trim()),
    from: req.target,
    to: next.target,
    home: ctx.home,
  };
}
export async function drafts(
  req,
  ctx,
  { id, get, save, secure, stored, find, permitted },
) {
  const { home, studio, safeStorage, signal, run } = ctx;
  const routed = (name) =>
    studio.profiles.find((p) => p.label === studio.routes[name])?.target;
  const send = (target, text, key, checkpoint) =>
    run(
      {
        type: "chat",
        target,
        text,
        key,
        [internal]: true,
        [commit]: checkpoint,
      },
      signal,
    );
  signal.throwIfAborted();
  if (["summarize", "translate", "proofread"].includes(req.action)) {
    const target = routed(req.action);
    if (!target) throw Error("profile");
    permitted(target, ctx);
    const instructions = {
      summarize: ctx.choose(
        "Aşağıdaki metni Türkçe özetle.",
        "Summarize this text in English.",
      ),
      translate: ctx.choose(
        "Aşağıdaki metni Türkçeye çevir.",
        "Translate this text into English.",
      ),
      proofread: ctx.choose(
        "Aşağıdaki metnin yalnız yazım hatalarını düzelt.",
        "Correct only the spelling in this text.",
      ),
    };
    return send(
      target,
      instructions[req.action] + "\n\n" + req.text,
      await stored(target, ctx),
    );
  }
  if (req.action === "fallback") {
    const previous = ticket;
    clearFailure();
    const target = routed("fallback");
    if (
      !previous ||
      previous.home !== home ||
      previous.expires <= Date.now() ||
      previous.text !== digest(req.text) ||
      !target ||
      id(target) !== id(previous.to) ||
      id(target) === id(previous.from)
    )
      throw Error("stale");
    permitted(target, ctx);
    return send(target, req.text, await stored(target, ctx));
  }
  if (!secure(safeStorage)) throw Error("vault");
  const file = join(home, "drafts.enc");
  const bytes = await get(file);
  let items = [];
  if (bytes) {
    try {
      items = encryptedData.parse(JSON.parse(safeStorage.decryptString(bytes)));
    } catch {
      throw Error("vault");
    }
  }
  const persist = async () =>
    save(
      file,
      safeStorage.encryptString(JSON.stringify(encryptedData.parse(items))),
    );
  const describe = () =>
    JSON.stringify(items.map(({ binding, text, ...info }) => info));
  if (req.action === "drafts") return describe();
  if (req.action === "enqueue") {
    const target = routed("chat") ?? req.target;
    if (!find(target, studio)) throw Error("profile");
    if (items.length >= 25) throw Error("full");
    const key = await stored(target, ctx);
    if (req.key && req.key !== key) throw Error("credential");
    const uid = randomUUID();
    const binding = digest(home, uid, id(target), key);
    items.unshift({
      id: uid,
      text: req.text,
      at: Date.now(),
      target,
      pending: false,
      binding,
    });
    await persist();
    return describe();
  }
  const item = items.find((x) => x.id === req.id);
  if (!item) throw Error("stale");
  if (req.action === "deleteDraft") {
    items = items.filter((x) => x !== item);
    await persist();
    return describe();
  }
  if (req.action === "openDraft") return item.text;
  if (req.action !== "sendDraft" || item.pending) throw Error("uncertain");
  const target = item.target;
  permitted(target, ctx);
  if (!find(target, studio)) throw Error("profile");
  const key = await stored(target, ctx);
  if (item.binding !== digest(home, item.id, id(target), key))
    throw Error("credential");
  const result = await send(target, item.text, key, async () => {
    if (item.pending) throw Error("uncertain");
    item.pending = true;
    await persist();
  });
  items = items.filter((x) => x !== item);
  await persist().catch(() => {});
  return result;
}

export function reviewVision(req, expires) {
  return {
    ...req,
    [internal]: true,
    [commit]: () => {
      if (expires < Date.now()) throw Error("screen");
    },
  };
}
