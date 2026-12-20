import { z } from "zod";
const title = z
  .string()
  .trim()
  .min(2)
  .max(140)
  .regex(/^[^\u0000-\u001f]+$/u);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);
const mutation = { type: z.literal("trigger"), id: z.uuid() };
export const triggerRequest = z.union([
  z.strictObject({ ...mutation, action: z.literal("window"), title }),
  z.strictObject({ type: z.literal("trigger"), action: z.literal("list") }),
  z.strictObject({ ...mutation, action: z.enum(["folder", "remove", "ack"]) }),
  z.strictObject({
    ...mutation,
    action: z.literal("time"),
    at: clock,
    missed: z.enum(["ask", "skip"]),
  }),
]);
const common = { id: z.uuid(), pending: z.boolean() };
export const reminders = z
  .array(
    z.union([
      z.strictObject({ ...common, kind: z.literal("window"), title }),
      z.strictObject({
        ...common,
        kind: z.literal("time"),
        at: clock,
        missed: z.enum(["ask", "skip"]),
        next: z.number().int().positive(),
      }),
      z.strictObject({
        ...common,
        kind: z.literal("folder"),
        folder: z.string().min(1).max(4096),
        identity: z.string().max(100),
      }),
    ]),
  )
  .max(8);
