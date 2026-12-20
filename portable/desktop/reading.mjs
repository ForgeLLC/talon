import { z } from "zod";
const line = z
  .strictObject({
    text: z.string().trim().min(1).max(4096),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().positive().max(1),
    h: z.number().positive().max(1),
  })
  .refine((v) => v.x + v.w <= 1.00001 && v.y + v.h <= 1.00001);
export function readLines(raw, mac, { width, height }) {
  if (mac) return z.array(line).max(2000).parse(JSON.parse(raw)).slice(0, 200);
  const entries = new Map();
  for (const row of raw.split("\n")) {
    const [level, page, block, par, num, , left, top, w, h, , ...rest] =
      row.split("\t");
    const text = rest.join(" ").trim();
    if (level !== "5" || !text) continue;
    const id = [page, block, par, num].join("-"),
      prior = entries.get(id);
    const x = Number(left),
      y = Number(top);
    entries.set(id, {
      text: prior ? prior.text + " " + text : text,
      x: Math.min(prior?.x ?? x, x),
      y: Math.min(prior?.y ?? y, y),
      right: Math.max(prior?.right ?? 0, x + Number(w)),
      bottom: Math.max(prior?.bottom ?? 0, y + Number(h)),
    });
  }
  return [...entries.values()]
    .slice(0, 200)
    .map((r) =>
      line.parse({
        text: r.text,
        x: r.x / width,
        y: r.y / height,
        w: (r.right - r.x) / width,
        h: (r.bottom - r.y) / height,
      }),
    );
}
