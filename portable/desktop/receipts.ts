import { z } from "zod";
export const receiptRequest = z.strictObject({
  type: z.literal("receipts"),
  action: z.enum(["list", "clear"]),
});
export const receiptKind = z.enum([
  "chat",
  "plan",
  "vision",
  "speechService",
  "speak",
  "probe",
  "install",
  "oauth",
  "navigation",
  "residency",
]);
export const receipt = z.strictObject({
  at: z.number().int().nonnegative().max(8640000000000000),
  kind: receiptKind,
  host: z
    .string()
    .max(253)
    .regex(/^[a-z0-9._-]+$|^\[[a-f0-9:]+\]$/i),
  status: z.union([
    z.number().int().min(100).max(599),
    z.enum(["cancelled", "network", "handoff"]),
  ]),
});
export const entries = z.array(receipt).max(100);
export const receiptResult = z.strictObject({
  items: entries,
  missed: z.boolean(),
});
export type Receipt = z.infer<typeof receipt>;
