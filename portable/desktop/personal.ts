import { z } from "zod";
export const note = z.strictObject({
  id: z.uuid(),
  at: z.number().int(),
  value: z.string().trim().min(1).max(500),
});
export const notes = z.array(note).max(64);
export const personalRequest = z.union([
  z.strictObject({
    type: z.literal("personal"),
    action: z.enum(["list", "diagnose", "discover"]),
  }),
  z.strictObject({
    type: z.literal("personal"),
    action: z.literal("delete"),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("personal"),
    action: z.literal("save"),
    value: note.shape.value,
    id: z.uuid().optional(),
  }),
]);
