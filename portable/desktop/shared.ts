import { flowRequest } from "./flow";
import { speechRequest } from "./speech-services";
import { personalRequest } from "./personal";
import { studioSchema, type Studio } from "./studio";
import { z } from "zod";
import { profile } from "../../src/profile";
export const ipc = z.union([
  flowRequest,
  speechRequest,
  personalRequest,
  z.strictObject({
    type: z.literal("annotate"),
    mode: z.enum(["pen", "arrow", "label"]),
    text: z.string().max(100),
    display: z.number().int().optional(),
  }),
  z.strictObject({ type: z.literal("access"), action: z.literal("scan") }),
  z.strictObject({
    type: z.literal("access"),
    action: z.literal("press"),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("snapshot"),
    display: z.number().int().optional(),
  }),
  z.strictObject({ type: z.literal("forgetFrame") }),
  z.strictObject({
    type: z.literal("vision"),
    target: profile,
    key: z.string().max(1200),
    text: z.string().trim().min(1).max(6000),
    frame: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("plan"),
    target: profile,
    key: z.string().max(1200),
    text: z.string().trim().min(1).max(6000),
  }),
  z.strictObject({ type: z.literal("studio"), value: studioSchema }),
  z.strictObject({
    type: z.literal("chrome"),
    action: z.enum(["folder", "transfer", "cancel"]),
  }),
  z.strictObject({
    type: z.literal("office"),
    request: z.strictObject({
      op: z
        .number()
        .int()
        .refine((n) => (n >= 61 && n <= 90) || (n >= 111 && n <= 120)),
      path: z.string().max(1500),
      other: z.string().max(1500),
      arg: z.string().max(4000),
      parallel: z.string().max(1500).optional(),
      pages: z.number().int().min(1).max(5000).optional(),
    }),
  }),
  z.strictObject({ type: z.literal("officeSetup") }),
  z.strictObject({ type: z.literal("pick"), folder: z.boolean() }),
  z.strictObject({
    type: z.literal("mail"),
    recipient: z.email().max(255),
    body: z.string().max(8000),
  }),
  z.strictObject({ type: z.literal("copy"), text: z.string().max(8192) }),

  z.strictObject({ type: z.literal("settings") }),
  z.strictObject({ type: z.literal("profile"), target: profile.nullable() }),
  z.strictObject({
    type: z.literal("save"),
    language: z.enum(["tr", "en"]),
    dark: z.boolean(),
  }),
  z.strictObject({ type: z.literal("resize"), expanded: z.boolean() }),
  z.strictObject({
    type: z.literal("queue"),
    action: z.literal("add"),
    text: z.string().min(1).max(600),
  }),
  z.strictObject({ type: z.literal("queue"), action: z.literal("list") }),
  z.strictObject({
    type: z.literal("queue"),
    action: z.enum(["remove", "run"]),
    id: z.uuid(),
  }),
  z.strictObject({ type: z.literal("quit") }),
  z.strictObject({ type: z.literal("stop") }),
  z.strictObject({
    type: z.literal("ocr"),
    display: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal("desktop"),
    action: z.enum(["type", "click", "up", "down"]),
    text: z
      .string()
      .max(128)
      .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u),
  }),
  z.strictObject({ type: z.literal("screens") }),
  z.strictObject({
    type: z.literal("export"),
    text: z.string().min(1).max(32000),
  }),
  z.strictObject({
    type: z.literal("browser"),
    action: z.enum(["open", "back", "forward", "read", "find", "close"]),
    text: z.string().max(2048),
  }),
  z.strictObject({ type: z.literal("history"), clear: z.boolean() }),
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
  z.strictObject({
    type: z.literal("mark"),
    display: z.number().int().optional(),
    text: z.string().max(120),
  }),
  z.strictObject({ type: z.literal("install") }),
  z.strictObject({
    type: z.literal("audio"),
    wav: z.string().max(1920060).base64(),
    lang: z.enum(["tr", "en"]),
  }),
  z.strictObject({
    type: z.literal("local"),
    text: z.string().min(1).max(600),
    preview: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("chat"),
    target: profile,
    key: z.string().max(1200),
    text: z.string().trim().min(1).max(6000),
  }),
]);
export type Request = z.infer<typeof ipc>;
export interface Settings {
  language: "tr" | "en";
  dark: boolean;
  installed: boolean;
  platform: string;
  smoke: boolean;
  studio?: Studio;
  saved?: z.infer<typeof profile>;
}
export type Result =
  { ok: true; value: string | Settings } | { ok: false; error: string };
const commands = new Map([
  ["system", "observe"],
  ["show system info", "observe"],
  ["sistem", "observe"],
  ["sistem bilgilerini göster", "observe"],
  ["hesap makinesi", "calculator"],
  ["hesap makinesini aç", "calculator"],
  ["open calculator", "calculator"],
  ["calculator", "calculator"],
  ["metin editörü", "editor"],
  ["metin editörünü aç", "editor"],
  ["not defterini aç", "editor"],
  ["open text editor", "editor"],
  ["editor", "editor"],
  ["document", "document"],
  ["belge", "document"],
]);
export function parseSteps(text: string) {
  const parts = text
    .toLowerCase()
    .replaceAll("i̇", "i")
    .replace(/[’']/gu, "")
    .replace(/[.!?]+$/u, "")
    .split(/\s*,\s*|\s+(?:sonra|then)\s+/u);
  if (parts.length > 12) throw Error("commands");
  const steps = parts.map((part) => {
    const value = part.trim().replace(/^(?:önce|first) /, "");
    const action = commands.get(value);
    if (action) return { action };
    const wait = /^(?:wait (\d{1,5}) ms|(\d{1,5}) ms bekle)$/.exec(value);
    const ms = Number(wait?.[1] ?? wait?.[2]);
    if (ms >= 1 && ms <= 30000) return { action: "wait", ms };
    throw Error("commands");
  });
  if (
    steps.filter((s) => ["editor", "calculator"].includes(s.action)).length > 2
  )
    throw Error("commands");
  return steps;
}
