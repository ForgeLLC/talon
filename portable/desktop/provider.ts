import { z } from "zod";
import { profile } from "../../src/profile";
const label = z.string().max(60).default("");
export const routes = z.strictObject({
  chat: label,
  plan: label,
  vision: label,
  tts: label,
  fallback: label,
});
export const price = z
  .strictObject({
    perCall: z.number().min(0).max(10000),
    limit: z.number().min(0).max(1000000),
  })
  .refine((v) => !v.limit || v.perCall > 0);
export const draftInfo = z.strictObject({
  id: z.uuid(),
  target: profile,
  at: z.number().int(),
  pending: z.boolean(),
});
export const providerRequest = z.union([
  z.strictObject({ type: z.literal("provider"), action: z.literal("drafts") }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.literal("enqueue"),
    target: profile,
    text: z.string().trim().min(1).max(6000),
    key: z.string().max(1200),
  }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.literal("fallback"),
    text: z.string().trim().min(1).max(6000),
  }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.enum(["openDraft", "sendDraft", "deleteDraft"]),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.enum(["inspect", "remove", "probe"]),
    target: profile,
  }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.literal("store"),
    target: profile,
    key: z
      .string()
      .trim()
      .min(1)
      .max(1200)
      .regex(/^[!-~]+$/),
  }),
  z.strictObject({
    type: z.literal("provider"),
    action: z.literal("speak"),
    text: z.string().trim().min(1).max(4096),
  }),
]);
export type ProviderRequest = z.infer<typeof providerRequest>;
export const stats = z.strictObject({
  vault: z.boolean(),
  saved: z.boolean(),
  attempts: z.number(),
  spent: z.number(),
  last: z.string(),
  time: z.number(),
});
