import Papa from "papaparse";
import { z } from "zod";
const scalar = z.union([
  z.string().max(4096),
  z.number(),
  z.boolean(),
  z.null(),
]);
const field = z
  .string()
  .trim()
  .min(1)
  .max(90)
  .refine((k) => !["__proto__", "constructor", "prototype"].includes(k));
export const rows = z
  .array(z.record(field, scalar).refine((r) => Object.keys(r).length > 0))
  .min(1)
  .max(10000);
export type Row = z.infer<typeof rows>[number];
export const tasks = [
  "Müşteri eşleştir",
  "Yinelenen kayıtlar",
  "Destek yönlendir",
  "Yanıt süreleri",
  "Jira geçiş planı",
  "Notion alan eşleştirme",
  "Stok farkları",
  "Sipariş hareketi",
  "Masraf eşleştir",
  "Sürüm çakışmaları",
  "Veri sözleşmesi",
] as const;
export const fields = [
  ["ad, kurum, numara", "ad, kurum, numara"],
  ["ad, kurum, eposta", ""],
  ["ürün, sürüm, konu", "ürün, sürüm, konu, ekip"],
  ["id, açılış, hedefDakika, durum (isteğe bağlı)", ""],
  ["id, durum", "id, kaynak, hedef, zorunlu (virgüllü alan adları)"],
  [
    "kaynak alanlar",
    "kaynak, hedef, tür (metin, tarih, kişi, seçenek), seçenekler",
  ],
  ["kod, miktar", "kod, miktar"],
  ["sipariş, tarih, durum, güncelleme (isteğe bağlı)", ""],
  ["tarih, tutar, para", "tarih, tutar, para"],
  ["id, sürüm", "id, sürüm"],
  ["kaynak alanlar", "alan, tür (sayı, metin, tarih, para), birim"],
];
const norm = (v: unknown) =>
  String(v ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFC")
    .toLocaleLowerCase("tr-TR");
const date = (v: unknown) => {
  if (!check(v, { tür: "tarih" })) throw "Geçersiz tarih.";
  const n = Date.parse(String(v));
  if (!Number.isFinite(n)) throw "Geçersiz tarih.";
  return n;
};
const num = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw "Sayısal alan bekleniyor.";
  return v;
};
function check(value: unknown, spec: Row) {
  switch (spec.tür) {
    case "tarih":
      return (
        typeof value === "string" &&
        /^\d{4}-\d\d-\d\d/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(Date.parse(value.slice(0, 10))).toISOString().slice(0, 10) ===
          value.slice(0, 10)
      );
    case "kişi":
      return (
        typeof value === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)
      );
    case "seçenek":
      return (
        !!norm(value) &&
        String(spec.seçenekler ?? "")
          .split(",")
          .map(norm)
          .includes(norm(value))
      );
    case "metin":
      return typeof value === "string";
    case "sayı":
    case "para":
      return typeof value === "number";
    default:
      return false;
  }
}
function nearby(rows: Row[]) {
  // Aynı kurumda yazım farkları için tek karakter silme dizini.
  const buckets = new Map<string, Map<string, Row>>(),
    result: Row[] = [];
  const fold = (s: unknown) =>
    norm(s)
      .replaceAll("ı", "i")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^\p{L}\p{N}]/gu, "");
  let budget = 250000;
  for (const row of rows) {
    const name = fold(row.ad),
      company = fold(row.kurum);
    if (name.length < 3 || name.length > 80 || !company || company.length > 120)
      continue;
    const keys = [
      name,
      ...Array.from(name, (_, i) => name.slice(0, i) + name.slice(i + 1)),
    ];
    const matched = new Set<string>();
    for (const key of keys) {
      const id = company + "|" + key;
      const group = buckets.get(id) ?? new Map<string, Row>();
      for (const [other, candidate] of group) {
        if (--budget < 0) throw "Karşılaştırma sınırı aşıldı.";
        if (matched.has(other) || norm(row.ad) === norm(candidate.ad)) continue;
        if (name.length === other.length && name !== other) {
          const different = [...name]
            .map((c, i) => (c === other[i] ? -1 : i))
            .filter((i) => i >= 0);
          const [i, j] = different;
          if (
            different.length !== 1 &&
            !(
              different.length === 2 &&
              j === i + 1 &&
              name[i] === other[j] &&
              name[j] === other[i]
            )
          )
            continue;
        }
        matched.add(other);
        result.push({
          ad: row.ad,
          kurum: row.kurum,
          aday: candidate.ad,
          sonuç: "Benzer ad · Elle incele",
        });
        if (result.length > 2000)
          throw "Çok fazla benzer kayıt var. Daha küçük bir liste seç.";
      }
      if (!group.has(name)) group.set(name, row);
      buckets.set(id, group);
      if (buckets.size > 150000)
        throw "Benzerlik taraması için listeyi küçült.";
    }
  }
  return result;
}
export function report(
  kind: number,
  a: Row[],
  b: Row[],
  query = "",
  now = Date.now(),
) {
  if (kind === 7) {
    if (!query.trim()) throw "Sipariş numarasını gir.";
    const candidates = a
      .filter((r) => norm(r.sipariş) === norm(query))
      .map((r) => ({
        r,
        at: date(r.tarih),
        updated: date(norm(r.güncelleme) ? r.güncelleme : r.tarih),
      }))
      .sort((x, y) => y.at - x.at || y.updated - x.updated);
    const first = candidates[0];
    if (!first) return [];
    const ties = candidates.filter(
      (c) => c.at === first.at && c.updated === first.updated,
    );
    return ties.map(({ r }) => ({
      ...r,
      sonuç:
        ties.length > 1 ? "Eşzamanlı hareketler · Elle incele" : "Son hareket",
      kaynakGüncellemesi: norm(r.güncelleme) ? r.güncelleme : "Bildirilmedi",
    }));
  }
  if (kind === 3)
    return a
      .filter(
        (r) =>
          ![
            "kapalı",
            "tamamlandı",
            "çözüldü",
            "iptal",
            "closed",
            "done",
            "resolved",
            "cancelled",
            "canceled",
            "completed",
            "iptal edildi",
          ].includes(norm(r.durum)),
      )
      .map((r) => {
        if (num(r.hedefDakika) <= 0 || date(r.açılış) > now || !norm(r.id))
          throw "Kayıt açılışı, kimlik veya süre geçersiz.";
        const minutes = Math.floor((now - date(r.açılış)) / 60000);
        return {
          id: r.id,
          bekleme: minutes,
          kalan: num(r.hedefDakika) - minutes,
        };
      })
      .sort((x, y) => x.kalan - y.kalan || y.bekleme - x.bekleme);
  if (kind === 5 || kind === 10) {
    if (!b.length || b.length > 100 || b.length * a.length > 100000)
      throw "Eşleştirme sınırı aşıldı.";
    return a.map((row, i) => {
      const out: Row = {};
      for (const spec of b) {
        const src = field.parse(spec.kaynak ?? spec.alan),
          dest = field.parse(spec.hedef ?? spec.alan);
        if (
          !Object.hasOwn(row, src) ||
          Object.hasOwn(out, dest) ||
          !check(row[src], spec) ||
          (spec.tür === "para" &&
            (!norm(spec.birim) || norm(spec.birim) !== norm(row.para)))
        )
          throw "Aktarım durdu. Satır " + (i + 1) + " · " + src;
        out[dest] = row[src];
      }
      return out;
    });
  }
  const keys = (
    {
      0: ["ad", "kurum", "numara"],
      1: ["ad", "kurum"],
      2: ["ürün", "sürüm", "konu"],
      4: ["id"],
      6: ["kod"],
      8: ["tarih", "tutar", "para"],
      9: ["id"],
    } as Record<number, string[]>
  )[kind];
  if (!keys) throw "Geçersiz işlem.";
  const key = (r: Row) => {
    if (keys.some((k) => !norm(r[k]))) throw "Eksik alan · " + keys.join(", ");
    if (kind === 6) num(r.miktar);
    if (kind === 8) {
      date(r.tarih);
      num(r.tutar);
      const code = String(r.para).trim().toUpperCase();
      if (!/^(?:[A-Z]{3}|TL|₺)$/.test(code)) throw "Geçersiz para birimi.";
      return JSON.stringify([
        r.tarih,
        r.tutar,
        code === "TL" || code === "₺" ? "TRY" : code,
      ]);
    }
    return JSON.stringify(keys.map((k) => norm(r[k])));
  };
  const index = new Map<string, Row[]>();
  for (const row of kind === 1 ? a : b) {
    const id = key(row);
    if (kind === 6 && index.has(id))
      throw "İkinci stok listesinde yinelenen ürün kodu.";
    if (!index.has(id)) index.set(id, []);
    index.get(id)!.push(row);
  }
  if (kind === 1) {
    const emails = new Map<string, Set<string>>();
    for (const r of a) {
      const email = String(r.eposta ?? "")
        .trim()
        .toLowerCase();
      if (!email) continue;
      if (!emails.has(email)) emails.set(email, new Set());
      emails.get(email)!.add(key(r));
    }
    const same = [...emails]
      .filter(([, records]) => records.size > 1)
      .map(([eposta, records]) => ({
        eposta,
        adet: records.size,
        sonuç: "Farklı ad veya kurum · Aynı e-posta",
      }));
    return [
      ...same,
      ...nearby(a),
      ...[...index.values()]
        .filter((group) => group.length > 1)
        .map((group) => ({
          ad: group[0].ad,
          kurum: group[0].kurum,
          adet: group.length,
        })),
    ];
  }
  const ambiguous = new Set<string>();
  if (kind === 8) {
    const seen = new Set<string>();
    for (const row of a) {
      const id = key(row);
      if (seen.has(id)) ambiguous.add(id);
      seen.add(id);
    }
  }
  const used = new Set<string>();
  const result: Row[] = [];
  for (const r of a) {
    const k = key(r),
      matches = index.get(k) ?? [];
    if (used.has(k) && (kind === 6 || kind === 9))
      throw "Tekrarlanan kimlik · " + k;
    const repeat = ambiguous.has(k);
    used.add(k);
    if (kind === 4 && matches.length) {
      if (result.length + matches.length > 10000)
        throw "Geçiş sayısı sınırı aşıldı.";
      for (const m of matches) {
        const required = String(m.zorunlu ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        const missing = required.filter(
          (t) => !Object.hasOwn(r, t) || !norm(r[t]),
        );
        result.push({
          id: r.id,
          kaynak: m.kaynak,
          hedef: m.hedef,
          zorunlu: required.join(", "),
          sonuç:
            !norm(r.durum) || !norm(m.hedef) || norm(r.durum) !== norm(m.kaynak)
              ? "Geçiş kapalı"
              : missing.length
                ? "Eksik · " + missing.join(", ")
                : "Plan hazır",
        });
      }
      continue;
    }
    if (matches.length !== 1 || (kind === 8 && repeat)) {
      result.push({
        ...r,
        sonuç: !matches.length
          ? kind === 6
            ? "Yalnız ilk dosyada"
            : "Kayıt bulunamadı"
          : "Elle incele",
      });
      continue;
    }
    const m = matches[0];
    if (kind === 6) {
      const diff = num(r.miktar) - num(m.miktar);
      if (diff)
        result.push({
          kod: r.kod,
          ilk: r.miktar,
          ikinci: m.miktar,
          fark: Number(diff.toPrecision(12)),
        });
    } else if (kind === 9) {
      if (!norm(r.sürüm) || r.sürüm !== m.sürüm)
        result.push({ id: r.id, sonuç: "Değişmiş veya sürüm eksik" });
      else {
        const changed = [
          ...new Set([...Object.keys(r), ...Object.keys(m)]),
        ].filter(
          (field) =>
            !Object.hasOwn(m, field) ||
            !Object.hasOwn(r, field) ||
            m[field] !== r[field],
        );
        if (changed.length)
          result.push({
            id: r.id,
            sonuç: "Aynı sürümde içerik değişmiş",
            alanlar: changed.join(", "),
          });
      }
    } else if (kind === 2) result.push({ ...r, ekip: m.ekip || "Atanmadı" });
    else
      result.push({
        ...r,
        eşleşen: m.id ?? m.numara ?? "Aday",
        sonuç: "Eşleşti",
      });
  }
  if (kind === 6 || kind === 9)
    for (const r of b)
      if (!used.has(key(r)))
        result.push({ ...r, sonuç: "Yalnız ikinci dosyada" });
  return result;
}

export function parseRecords(
  name: string,
  raw: string,
  numeric: string[] = [],
): Row[] {
  const text = raw.replace(/^\uFEFF/, "");
  if (!/\.csv$/i.test(name)) return rows.parse(JSON.parse(text));
  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: "greedy",
    delimitersToGuess: [";", ",", "\t"],
    preview: 10002,
  });
  const header = parsed.data.shift()?.map((k) => field.parse(k.trim()));
  if (
    !header?.length ||
    header.length > 100 ||
    new Set(header).size !== header.length ||
    parsed.errors.some(
      (e) => e.code !== "UndetectableDelimiter" || header.length !== 1,
    )
  )
    throw "CSV sütunlarını ve tırnakları kontrol et.";
  const numbers = new Set(["miktar", "tutar", "hedefDakika", ...numeric]);
  return rows.parse(
    parsed.data.map((line, i) => {
      if (line.length !== header.length)
        throw "Sütun sayısı hatalı · Satır " + (i + 2);
      return Object.fromEntries(
        header.map((key, j) => {
          const v = line[j].trim();
          if (numbers.has(key)) {
            if (!/^-?\d{1,15}(?:[.,]\d{1,8})?$/.test(v))
              throw "Geçersiz sayı · " + key + " · Satır " + (i + 2);
            return [key, Number(v.replace(",", "."))];
          }
          const match = v.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
          if (match && ["tarih", "açılış", "güncelleme"].includes(key)) {
            const iso = [match[3], match[2], match[1]].join("-");
            date(iso);
            return [key, iso];
          }
          return [key, v];
        }),
      );
    }),
  );
}
