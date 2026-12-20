import { z } from "zod";
export const fileRequest = z.union([
  z.strictObject({ type: z.literal("organize"), action: z.literal("pick") }),
  z.strictObject({
    type: z.literal("organize"),
    action: z.literal("move"),
    id: z.uuid(),
  }),
]);
export const files = z.strictObject({
  folder: z.string(),
  skipped: z.number(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        source: z.string(),
        target: z.string(),
        blocked: z.boolean(),
      }),
    )
    .max(500),
});
