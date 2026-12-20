import { z } from "zod";
export const aliasName = z
  .string()
  .trim()
  .normalize()
  .min(2)
  .max(40)
  .regex(/^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u);
export const systemRequest = z.strictObject({
  type: z.literal("system"),
  action: z.enum([
    "windows",
    "tile",
    "bookmark",
    "returnWindow",
    "pin",
    "capability",
    "eject",
    "packages",
    "packageOpen",
    "focus",
    "minimize",
    "left",
    "right",
    "center",
    "full",
    "audio",
    "volume",
    "route",
    "selectOutput",
    "printers",
    "retry",
    "apps",
    "launch",
    "setAlias",
    "aliases",
    "removeAlias",
    "open",
    "startup",
    "resources",
    "disks",
    "devices",
    "settings",
    "readiness",
  ]),
  alias: aliasName.optional(),
  ids: z.array(z.uuid()).min(2).max(6).optional(),
  id: z.uuid().optional(),
  display: z.number().int().optional(),
  level: z.number().int().min(0).max(100).optional(),
  output: z.uuid().optional(),
  panel: z
    .enum([
      "main",
      "bluetooth",
      "display",
      "sound",
      "printers",
      "network",
      "keyboard",
    ])
    .optional(),
});
export const row = z.strictObject({
  id: z.uuid(),
  name: z.string().max(800),
  kind: z.enum([
    "window",
    "usb",
    "package",
    "device",
    "sink",
    "stream",
    "app",
    "alias",
    "job",
    "info",
  ]),
  level: z.number().optional(),
});
export const systemView = z.strictObject({
  message: z.string(),
  items: z.array(row).max(150),
});
export type SystemRequest = z.infer<typeof systemRequest>;
export type Row = z.infer<typeof row>;
