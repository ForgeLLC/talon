import { z } from "zod";
export const tools = {
  calc: "Hesap makinesini aç",
  notepad: "Not Defteri’ni aç",
  explorer: "Dosya Gezgini",
  paint: "Paint",
  edge: "Edge",
  chrome: "Chrome",
  site: "İzin verilen siteyi Edge ile aç",
  nav_down: "Aşağı kaydır",
  nav_up: "Yukarı kaydır",
  nav_home: "Sayfanın başına git",
  nav_end: "Sayfanın sonuna git",
  nav_next: "Sonraki sekme",
  nav_previous: "Önceki sekme",
  nav_zoomIn: "Yakınlaştır",
  nav_zoomOut: "Uzaklaştır",
  nav_reset: "Ölçeği sıfırla",
  question: "Devam edilsin mi?",
};
const step = z.strictObject({
  tool: z.enum([
    "nav_down",
    "nav_up",
    "nav_home",
    "nav_end",
    "nav_next",
    "nav_previous",
    "nav_zoomIn",
    "nav_zoomOut",
    "nav_reset",
    "question",
    "calc",
    "notepad",
    "explorer",
    "paint",
    "edge",
    "chrome",
    "site",
  ]),
  when: z.enum(["always", "yes", "no"]),
});
export const plugin = z
  .strictObject({
    name: z.string().trim().min(1).max(64),
    steps: z.array(step).min(1).max(16),
  })
  .refine(({ steps }) => {
    let ask = false;
    for (const item of steps) {
      if (item.tool === "question" && item.when !== "always") return false;
      if (item.when !== "always" && !ask) return false;
      ask ||= item.tool === "question";
    }
    return true;
  });
export const snapshot = z
  .strictObject({
    plan: plugin,
    index: z.number().int().min(0).max(16),
    answer: z.boolean().nullable(),
    verify: z.boolean(),
  })
  .refine(
    (s) =>
      s.index <= s.plan.steps.length && (!s.verify || !!s.plan.steps[s.index]),
  );
export type Routine = z.infer<typeof snapshot>;
export type Step = Routine["plan"]["steps"][number];
export function next(state: Routine, answer = state.answer): Routine {
  let index = state.index + 1;
  while (index < state.plan.steps.length) {
    const condition = state.plan.steps[index].when;
    if (condition === "always" || condition === (answer ? "yes" : "no")) break;
    index++;
  }
  return { ...state, index, answer, verify: false };
}
export function create(plan: Routine["plan"]): Routine {
  return { plan, index: 0, answer: null, verify: false };
}
