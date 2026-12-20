import { z } from "zod";
export const recallKeys = ["Space", "T", "F8", "F9"] as const;
export const dockWidths = [680, 820, 960] as const;
const dockWidth = z.union([z.literal(680), z.literal(820), z.literal(960)]);
export const directions = ["left", "center", "right", "top", "bottom"] as const;
export const barRequest = z.union([
  z.strictObject({
    type: z.literal("bar"),
    action: z.literal("move"),
    direction: z.enum(directions),
  }),
  z.strictObject({
    type: z.literal("bar"),
    action: z.enum(["minimize", "maximize"]),
  }),
  z.strictObject({
    type: z.literal("bar"),
    action: z.enum(["status", "settings", "locate", "shortcut", "disable"]),
    display: z.number().int().optional(),
    key: z.enum(recallKeys).optional(),
  }),
  z.strictObject({
    type: z.literal("bar"),
    action: z.literal("layout"),
    display: z.number().int().optional(),
    width: dockWidth,
    edge: z.enum(["top", "bottom"]),
  }),
  z.strictObject({
    type: z.literal("bar"),
    action: z.literal("focus"),
    system: z.boolean().optional(),
    minutes: z.union([
      z.literal(0),
      z.literal(15),
      z.literal(25),
      z.literal(50),
    ]),
  }),
]);
export const barView = z.strictObject({
  until: z.number(),
  maximized: z.boolean(),
  shortcut: z.boolean(),
  gnome: z.boolean(),
  system: z.boolean(),
  restoreFailed: z.boolean(),
  key: z.enum(recallKeys),
  width: dockWidth,
  edge: z.enum(["top", "bottom", "free"]),
});
export function position(
  area: { x: number; y: number; width: number; height: number },
  size: { width: number; height: number },
  center: number,
  top: number,
) {
  const width = Math.min(area.width, size.width),
    height = Math.min(area.height, size.height);
  return {
    width,
    height,
    x: Math.round(
      area.x +
        Math.max(
          0,
          Math.min(area.width - width, area.width * center - width / 2),
        ),
    ),
    y: Math.round(area.y + Math.max(0, Math.min(area.height - height, top))),
  };
}
