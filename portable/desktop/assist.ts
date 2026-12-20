import { z } from "zod";
const coord = z.number().min(0).max(1);
export const rectangle = z
  .strictObject({
    x: coord,
    y: coord,
    w: coord.positive(),
    h: coord.positive(),
  })
  .refine((r) => r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001);
export const assistRequest = z.union([
  z.strictObject({
    type: z.literal("assist"),
    action: z.enum([
      "replay",
      "status",
      "remember",
      "references",
      "reset",
      "clearHistory",
      "audit",
    ]),
  }),
  z.strictObject({
    type: z.literal("assist"),
    action: z.literal("copyNear"),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("assist"),
    action: z.enum(["crop", "redact"]),
    id: z.uuid(),
    rect: rectangle,
  }),
  z.strictObject({
    type: z.literal("assist"),
    action: z.literal("verify"),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("assist"),
    action: z.literal("rate"),
    id: z.uuid(),
    correct: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("mode"),
    value: z.enum(["normal", "preview", "guide", "drive", "background"]),
  }),
  z.strictObject({ type: z.literal("copyMark") }),
]);
export const history = z
  .array(
    z.strictObject({
      id: z.uuid(),
      path: z.string().max(4096),
      at: z.number().int(),
      identity: z.string(),
    }),
  )
  .max(30);
export const events = z
  .array(
    z.strictObject({
      id: z.uuid(),
      action: z.string().max(100),
      at: z.number(),
      status: z.enum(["pending", "done", "uncertain", "verified"]),
      end: z.number().optional(),
    }),
  )
  .max(150);
export const point = z.strictObject({
  x: coord,
  y: coord,
  confidence: coord.min(0.7),
});
export type Assist = z.infer<typeof assistRequest>;
