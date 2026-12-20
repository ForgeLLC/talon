import { z } from "zod";
export const roles = [
  "button",
  "tab",
  "group",
  "menu",
  "field",
  "check",
  "link",
] as const;
export const accessRequest = z.union([
  z.strictObject({
    type: z.literal("access"),
    action: z.literal("write"),
    id: z.uuid(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
  }),
  z.strictObject({ type: z.literal("access"), action: z.literal("scan") }),
  z.strictObject({
    type: z.literal("access"),
    action: z.literal("press"),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("access"),
    action: z.enum(["locate", "wait", "reveal"]),
    role: z.enum(roles),
    name: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
  }),
]);
