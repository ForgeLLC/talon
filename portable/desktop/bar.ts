import { z } from "zod";
export const barRequest = z.union([
  z.strictObject({
    type: z.literal("bar"),
    action: z.enum(["status", "settings", "locate", "shortcut", "disable"]),
    display: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal("bar"),
    action: z.literal("focus"),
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
  shortcut: z.boolean(),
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
