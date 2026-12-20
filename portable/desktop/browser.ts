import { z } from "zod";
export const browserRequest = z.strictObject({
  type: z.literal("browser"),
  action: z.enum([
    "open",
    "research",
    "connect",
    "receive",
    "disconnect",
    "back",
    "forward",
    "read",
    "find",
    "close",
    "list",
    "select",
    "reload",
    "top",
    "bottom",
    "up",
    "down",
    "zoomIn",
    "zoomOut",
    "reset",
    "links",
    "scan",
    "focus",
    "table",
    "pages",
    "meeting",
    "watchMeeting",
    "fill",
    "press",
    "follow",
    "apply",
  ]),
  text: z.string().max(2048),
  id: z.uuid().optional(),
  label: z.string().trim().max(120).optional(),
  value: z.string().trim().max(500).optional(),
  frame: z.string().trim().max(100).optional(),
  panel: z.string().trim().max(80).optional(),
  column: z.number().int().min(1).max(50).optional(),
  date: z.iso.date().optional(),
});
export const deviceRequest = z.union([
  z.strictObject({
    type: z.literal("browserDevice"),
    action: z.enum(["camera", "list", "status", "unlock"]),
  }),
  z.strictObject({
    type: z.literal("browserDevice"),
    action: z.enum(["preview", "lock"]),
    id: z.uuid(),
  }),
]);

export function researchURL(raw: string) {
  if (
    raw.length > 2048 ||
    !/^https:\/\/[a-z0-9.-]+(?=[/?#]|$)/i.test(raw) ||
    /[\s\p{Cc}\p{Cf}\\]/u.test(raw)
  )
    return;
  try {
    const url = new URL(raw);
    if (
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(
        url.hostname,
      ) ||
      /\.(localhost|local|internal|lan|home|arpa)$/u.test(url.hostname) ||
      url.href.length > 2048
    )
      return;
    return url.href;
  } catch {
    return;
  }
}
export function researchSources(text: string) {
  const urls = new Set<string>();
  for (const hit of text
    .slice(0, 100000)
    .matchAll(/\bhttps:\/\/[^\s<>"'\x60]+/giu)) {
    let candidate = hit[0].replace(/[.,;!?:\]}]+$/u, "");
    if (
      candidate.endsWith(")") &&
      candidate.split(")").length > candidate.split("(").length
    )
      candidate = candidate.slice(0, -1);
    const normalized = researchURL(candidate);
    if (normalized) urls.add(normalized);
    if (urls.size === 12) break;
  }
  return Array.from(urls);
}
export function sourceRequestAllowed(
  url: string,
  target: string,
  main: boolean,
) {
  const approved = researchURL(url);
  if (!approved || !researchURL(target)) return false;
  const a = new URL(approved),
    b = new URL(target);
  a.hash = "";
  b.hash = "";
  return main ? a.href === b.href : a.origin === b.origin;
}
export function sourceVerified(url: string, current: string, status: number) {
  return (
    status >= 200 &&
    status < 300 &&
    status !== 204 &&
    status !== 205 &&
    researchURL(url) === current &&
    !!current
  );
}
