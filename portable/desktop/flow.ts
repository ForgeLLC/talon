import { z } from "zod";
export const actions = [
  "question",
  "system",
  "calculator",
  "editor",
  "document",
  "wait 1000 ms",
] as const;
export const branches = ["always", "yes", "no"] as const;
const step = z.strictObject({
  action: z.enum(actions),
  when: z.enum(branches),
  prompt: z.string().max(140),
});
export type Step = z.infer<typeof step>;
export const plan = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    steps: z.array(step).min(1).max(16),
  })
  .refine(({ steps }) => {
    let asked = false;
    for (const s of steps) {
      if (s.when !== "always" && (!asked || s.action === "question"))
        return false;
      if (s.action === "question") {
        if (!s.prompt.trim()) return false;
        asked = true;
      } else if (s.prompt !== "") return false;
    }
    return true;
  });
export const routine = z
  .strictObject({
    id: z.uuid(),
    definition: plan,
    index: z.number().int().min(0).max(16),
    answer: z.boolean().nullable(),
    pending: z.boolean(),
  })
  .refine(
    (r) =>
      r.index <= r.definition.steps.length &&
      (!r.pending ||
        ["calculator", "editor"].includes(r.definition.steps[r.index]?.action)),
  );
export type Routine = z.infer<typeof routine>;
const mutation = {
  type: z.literal("flow"),
  id: z.uuid(),
  index: z.number().int().min(0).max(16),
};
export const flowRequest = z.union([
  z.strictObject({ type: z.literal("flow"), action: z.literal("list") }),
  z.strictObject({
    type: z.literal("flow"),
    action: z.literal("save"),
    definition: plan,
  }),
  z.strictObject({ ...mutation, action: z.enum(["step", "remove", "verify"]) }),
  z.strictObject({
    ...mutation,
    action: z.literal("answer"),
    answer: z.boolean(),
  }),
]);
export type FlowRequest = z.infer<typeof flowRequest>;
export const routines = z.array(routine).max(20);
export const response = z.strictObject({
  items: routines,
  message: z.string(),
});
export function advance(r: Routine) {
  r.pending = false;
  r.index++;
  while (r.index < r.definition.steps.length) {
    const branch = r.definition.steps[r.index].when;
    if (branch === "always" || branch === (r.answer ? "yes" : "no")) break;
    r.index++;
  }
}
