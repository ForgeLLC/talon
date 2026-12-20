import { z } from "zod";
export const spaces = z.enum(["personal", "work", "study"]);
export type Space = z.infer<typeof spaces>;
export const spaceRequest = z.strictObject({
  type: z.literal("space"),
  target: spaces,
});
