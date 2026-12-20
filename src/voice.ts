import { z } from "zod";
const mic = z.object({
  device: z.string().max(256).default(""),
  threshold: z.number().min(0.003).max(0.15).default(0.009),
});
const pairs = z.string().max(2400).default("");
export const voiceSchema = z.object({
  profile: z.enum(["headset", "desk"]).default("desk"),
  headset: mic.prefault({}),
  desk: mic.prefault({}),
  wake: z.string().trim().max(40).default(""),
  partial: z.boolean().default(true),
  interrupt: z.boolean().default(true),
  bilingual: z.boolean().default(true),
  timing: z.boolean().default(false),
  emphasis: z.string().max(500).default(""),
  learn: z.boolean().default(true),
  pace: z.number().min(0.65).max(1.7).default(1),
  delay: z.number().int().min(0).max(1600).default(0),
  pause: z.number().int().min(350).max(1600).default(600),
  dictionary: pairs,
  pronounce: pairs,
  aliases: pairs,
  mode: z.enum(["command", "prose", "code"]).default("command"),
});
export type Voice = z.infer<typeof voiceSchema>;
const fold = (s: string) =>
  s.replace(/[Iİ]/gu, "i").toLocaleLowerCase("tr-TR").replaceAll("ı", "i");
export function words(s: string) {
  return fold(s)
    .replace(/[.,!?;:’']/gu, "")
    .trim()
    .replace(/\s+/gu, " ");
}
export function afterWake(s: string, trigger: string) {
  const count = words(trigger).split(" ").length;
  if (!words(trigger)) return "";
  const tokens = s.trim().split(/\s+/u);
  return words(tokens.slice(0, count).join(" ")) === words(trigger)
    ? tokens.slice(count).join(" ")
    : "";
}
const rules = (s: string) =>
  s
    .split("\n")
    .slice(0, 100)
    .map((line) => {
      const i = line.indexOf("=");
      return i > 0 ? [line.slice(0, i).trim(), line.slice(i + 1).trim()] : [];
    })
    .filter(([a, b]) => a && b && a.length <= 90 && b.length <= 120);
export function replaceWords(
  s: string,
  mapping: string,
  record?: (offset: number, length: number, replacement: string) => void,
) {
  // Match whole words only. Replacement text is never re-evaluated as a rule.
  const table = new Map(rules(mapping).map(([a, b]) => [fold(a), b]));
  if (!table.size) return s;
  const keys = [...table.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
  return s
    .replace(
      new RegExp(
        "(?<![\\p{L}\\p{N}_])(" +
          keys.join("|").replaceAll("i", "[iİı]") +
          ")(?![\\p{L}\\p{N}_])",
        "giu",
      ),
      (token: string, _match: string, offset: number) => {
        const output = table.get(fold(token)) ?? token;
        record?.(offset, token.length, output);
        return output;
      },
    )
    .slice(0, record ? 18001 : 6000);
}
export function rewrite(raw: string, v: Voice) {
  const technical = v.bilingual
    ? "git hub=GitHub\ngithub=GitHub\njava script=JavaScript\ntype script=TypeScript\npull request=pull request\nnode js=Node.js\napi=API\nsql=SQL\nweb socket=WebSocket\nreact=React\nopen ai=OpenAI"
    : "";
  const alias = rules(v.aliases).find(([from]) => words(from) === words(raw));
  let s = replaceWords(
    alias?.[1] ?? raw,
    technical + "\n" + v.dictionary,
  ).trim();
  if (v.mode === "code") {
    s = replaceWords(
      s.replace(/[.?!]$/u, ""),
      "aç parantez=(\nkapat parantez=)\nnoktalı virgül=;\neşittir==\nalt çizgi=_\nnokta=.\nvirgül=,",
    )
      .replace(/\s*([()._])\s*/g, "$1")
      .replace(/\s+([,;])/g, "$1");
  } else if (v.mode === "prose" && s && !/[.!?…]$/u.test(s)) s += ".";
  else if (v.mode === "command") s = s.replace(/[.?!]$/u, "");
  return s;
}
export function correction(previous: string, raw: string) {
  if (words(raw) === "son kelimeyi sil")
    return previous.trim().replace(/\S+$/u, "").trimEnd();
  const edit = raw.trim().match(/^(.{1,100}?) yerine (.{1,100}?) yaz[.!?]?$/iu);
  if (edit && !edit[1].includes("="))
    return replaceWords(previous, edit[1] + "=" + edit[2]);
  return null;
}
export function dictate(previous: string, raw: string, v: Voice) {
  return (
    correction(previous, raw) ?? (previous + " " + rewrite(raw, v)).trim()
  ).slice(0, 6000);
}
export function readableNumbers(s: string) {
  return s
    .replace(
      /(^|\D)(0?5\d{2})[ -]?(\d{3})[ -]?(\d{2})[ -]?(\d{2})(?!\d)/gu,
      "$1$2 $3 $4 $5",
    )
    .replace(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g, "$1 / $2 / $3");
}
export function pauseFrames(base: number, longest: number) {
  return Math.ceil(Math.max(base, Math.min(1600, longest * 32 + 310)) / 32);
}

export function pronunciation(text: string, mapping: string) {
  const source: number[] = [];
  let start = 0;
  function plain(end: number) {
    for (let i = start; i < end; i++) source.push(i);
  }
  const spoken = replaceWords(text, mapping, (offset, length, replacement) => {
    plain(offset);
    for (let i = 0; i < replacement.length; i++) source.push(offset);
    start = offset + length;
  });
  if (spoken.length > 18000)
    return { spoken: text, indices: text.split(/\s+/u).map((_, i) => i) };
  plain(text.length);
  const original = Array.from(text.matchAll(/\S+/gu), (m) => m.index);
  let i = 0;
  const indices = Array.from(spoken.matchAll(/\S+/gu), (m) => {
    while (i + 1 < original.length && original[i + 1] <= source[m.index]) i++;
    return i;
  });
  return { spoken, indices };
}
