import { z } from "zod";
export const screenSchema = z.object({
  source: z.string().max(80).default(""),
  once: z.boolean().default(true),
  review: z.boolean().default(true),
  detail: z.boolean().default(false),
  diff: z.boolean().default(false),
  blocked: z
    .string()
    .max(2000)
    .default(
      "enabiz.gov.tr\nmhrs.gov.tr\n.turkiye.gov.tr\n.bank\n.hsbc.com\nakbank.com\nisbank.com.tr\ngarantibbva.com.tr\nyapikredi.com.tr\nziraatbank.com.tr\nsaglik.gov.tr",
    ),
});
export function restricted(value: string, blocked: string) {
  const s = value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .replaceAll("ı", "i");
  return (
    /\b(bankacilik|banking|internet subesi|e-nabiz|mhrs|hastane|saglik|patient portal)\b/i.test(
      s,
    ) ||
    blocked
      .toLowerCase()
      .split(/[\n,]/)
      .some((host) => {
        const part = host.trim().replace(/^\./, "");
        return part && s.includes(part);
      })
  );
}
export function changedRegion(pixels: ImageData, before: ImageData) {
  const { width: w, height: h } = pixels;
  let x = w,
    y = h,
    right = 0,
    bottom = 0;
  for (let i = 0; i < pixels.data.length; i += 4) {
    if (
      Math.max(
        Math.abs(pixels.data[i] - before.data[i]),
        Math.abs(pixels.data[i + 1] - before.data[i + 1]),
        Math.abs(pixels.data[i + 2] - before.data[i + 2]),
      ) < 28
    )
      continue;
    const a = (i >> 2) % w,
      b = Math.floor((i >> 2) / w);
    x = Math.min(x, a);
    right = Math.max(right, a);
    y = Math.min(y, b);
    bottom = Math.max(bottom, b);
  }
  if (right < x) throw "Önceki kareyle aynı. Görsel gönderilmedi.";
  x = Math.max(0, x - 12);
  y = Math.max(0, y - 12);
  return { x, y, right, bottom };
}
const claim = z.string().max(1100);
const answerSchema = z
  .array(
    z.object({
      source: z.number().int().min(1).max(3),
      summary: claim,
      price: claim,
      date: claim,
      terms: claim,
    }),
  )
  .max(3);
export const tabSchema = z.object({
  text: z.string().max(8000),
  url: z.url().max(420),
  title: z.string().max(600),
  fields: z.array(z.string().max(200)).max(320),
});
export type TabData = z.infer<typeof tabSchema>;
export function comparison(pages: Pick<TabData, "text">[], answer: string) {
  let rows: z.infer<typeof answerSchema> = [];
  try {
    const input = JSON.parse(
      answer
        .trim()
        .replace(/^```(?:json)?\s*/iu, "")
        .replace(/\s*```$/u, ""),
    );
    const parsed = answerSchema.parse(input);
    if (
      parsed.length === pages.length &&
      new Set(parsed.map((r) => r.source)).size === pages.length &&
      parsed.every((r) => r.source <= pages.length)
    )
      rows = parsed;
  } catch {
    rows = [];
  }
  return pages.map(({ text }, i) => {
    const line = (re: RegExp) =>
      text
        .split(/\n+/u)
        .find((s) => re.test(s))
        ?.trim()
        .slice(0, 200) ?? "";
    const row = rows.find((r) => r.source === i + 1);
    return {
      local: !row,
      summary: row?.summary || text.trim().slice(0, 220),
      price: row?.price || line(/₺|\b(?:TL|USD|TRY|EUR)\b|€|\$|fiyat/iu),
      date:
        row?.date ||
        line(
          /\d{1,4}[.\/-]\d{1,2}[.\/-]\d{1,4}|ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık/iu,
        ),
      terms:
        row?.terms ||
        line(/koşul|[iİ]ade|[iİ]ptal|şart|kargo|garanti|üyelik/iu),
    };
  });
}
