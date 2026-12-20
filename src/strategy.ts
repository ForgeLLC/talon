const lower = (s: string) => s.toLocaleLowerCase("tr-TR").trim();
const towns =
  "Ankara Bursa Ceyhan Çanakkale Denizli Edirne Fatsa Giresun Hatay Isparta İstanbul İzmir Jandarma Kayseri Lüleburgaz Manisa Niğde Ordu Ödemiş Pazar Rize Samsun Şırnak Tokat Uşak Ünye Van Yozgat Zonguldak".split(
    " ",
  );
export function literal(text: string) {
  const quoted = text.match(/^tırnak içinde\s+(.+?)\s+yaz[.!?]*$/iu);
  if (quoted) return quoted[1];
  if (!/^harf kodla\s+/iu.test(text)) return;
  const names = lower(text)
    .replace(/^harf kodla\s+/u, "")
    .replaceAll("yumuşak ge", "ğ")
    .split(/[, .]+/)
    .filter(Boolean);
  const values = names.map(
    (n) =>
      towns.find((t) => lower(t) === n)?.[0] ??
      ({ yumuşak: "Ğ", ğ: "Ğ" } as Record<string, string>)[n],
  );
  if (values.some((v) => !v)) throw "Kodlama sözlüğünde bulunmayan sözcük var.";
  return values.join("");
}
export function revised(s: string) {
  const recipient = s
    .trim()
    .match(
      /^(.+?)(?:,?\s+(?:yok|pardon|hayır|düzeltiyorum)[,:]?\s+)([^,]+?[’'](?:ya|ye|a|e))(\s+.*)?$/iu,
    );
  if (
    recipient &&
    !/(?:yok|pardon|hayır|düzeltiyorum)/iu.test(recipient[3] ?? "")
  ) {
    const before = recipient[1].match(
      /^(.*?)(?:\b(?:alıcı|kime)\s*[:=]\s*)(.+)$/iu,
    );
    if (before)
      return (
        recipient[1].slice(0, -before[2].length) +
        recipient[2] +
        (recipient[3] ?? "")
      ).trim();
  }
  const parts = s.split(
    /(?:,\s*(?:yok|hayır|pardon|düzeltiyorum)[,:]?\s+|\s+(?:yok|hayır|pardon|düzeltiyorum)[,:]\s+|\s+(?:yok|pardon|hayır|düzeltiyorum)\s+(?=(?:\S+\s+){0,2}\S+[’'](?:ye|ya|e|a)\b))/iu,
  );
  if (parts.length === 1) return s.trim();
  const start = parts[0].trim().split(/\s+/);
  const removed = start.pop() ?? "";
  if (/[’'](?:ye|ya|e|a)$/iu.test(removed)) {
    while (
      start.length &&
      /^\p{Lu}[\p{Ll}]+$/u.test(start.at(-1)!) &&
      !/^(?:Mektubu|Mesajı|Dosyayı|Belgeyi|Postayı|Bunu|Lütfen|Önce)$/u.test(
        start.at(-1)!,
      )
    )
      start.pop();
  }
  return [...start, parts.at(-1)!.trim()].join(" ").trim();
}
export function forbidden(s: string) {
  if (
    /(?:^|[\s,;:])(?:sil|gönder|gonder|yolla|paylaş|paylas|öde|onayla|satın al)(?:[.\s…–—-]+m[ae]?(?:yin|yın)?|m|[-…]|\.{2,})(?=$|[\s,;:.!?])/u.test(
      lower(s).normalize("NFC"),
    )
  )
    return true;
  if (
    /(?:^|[\s,;:])(?:asla|vazgeç|iptal ediyorum|geri al|istemem|istemiyorum|olmasın|yapılmasın|hayır|sakın)(?:$|[\s,;:.!?])/u.test(
      lower(s),
    )
  )
    return true;
  return /(?:^|[\s,;:])(?:silme|gönderme|paylaşma|kapatma|açma|kaydetme|indirme|tıklama|başlatma|basma|onaylama|yollama|taşıma|yazma|kopyalama|iptal et|vazgeçtim|sakın|yapma|dur|çalıştırma|yükleme|düzenleme|değiştirme|kesme|yapıştırma|kaldırma|aktarma|durdurma|yayımlama|yayınlama|ödeme|satın alma|uygulama yapma|istemiyorum|vazgeç|gonderme|paylasma|acma|tiklama|calistirma)(?:yin|yın|yınız|yiniz|sın|sin|yelim|yalım|malı|meli|nı|ni|yacak|yecek|dan|den|mış|miş|sınlar|sinler)?(?=$|[\s,;:.!?])/u.test(
    lower(s),
  );
}
export function needsVoiceConfirmation(text: string) {
  return /(?:^|[\s,;:])(?:sil|gönder|yolla|paylaş|satın al|öde|yayınla|yayımla|onayla|kaldır|boşalt|taşı|üzerine yaz|gonder|paylas)(?=$|[\s,.!?;:])/u.test(
    lower(text),
  );
}
export function planSpeech(s: string) {
  const raw = lower(s)
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(
      /,? (?:daha sonra|ardından|son olarak|sonrasında|en son) /gu,
      ", sonra ",
    );
  const permitted = raw.match(
    /^(.+?)(?:,?\s+ama\s+)(?:asla )?(?:paylaşma|gönderme|silme)(?:(?:, ?| ve )(?:paylaşma|gönderme|silme))*[.!?]*$/u,
  );
  const prefix = permitted?.[1]?.replace(
    / (?:ardından|daha sonra) /gu,
    " sonra ",
  );
  if (
    prefix &&
    /^(?:önce )?(?:aşağı kaydır|yukarı kaydır|başa dön|en alta git|yakınlaştır|uzaklaştır|sonraki sekme|önceki sekme)(?:,? (?:ve )?sonra (?:aşağı kaydır|yukarı kaydır|başa dön|en alta git|yakınlaştır|uzaklaştır|sonraki sekme|önceki sekme))*$/u.test(
      prefix,
    )
  ) {
    const safe = prefix.replace(/^önce /u, "").split(/,? (?:ve )?sonra /u);
    if (safe.length <= 8) return { teach: true, blocked: false, steps: safe };
  }
  if (prefix && /^(?:önce )?indir,? (?:ve )?sonra aç$/u.test(prefix)) {
    return {
      teach: true,
      blocked: false,
      steps: ["indir", "aç"],
      transfer: true,
    };
  }
  const teach = raw.startsWith("bana göstererek yap");
  const sequence = raw
    .replace(/^(?:bana göstererek yap[, :]*|önce\s+)+/u, "")
    .split(/(?:,?\s+(?:ve )?(?:sonra|ardından|daha sonra)\s+|,?\s+ama\s+)/u);
  if (sequence.length > 8) throw "Tek komutta en fazla sekiz adım var.";
  if (sequence.some(forbidden)) return { teach, blocked: true, steps: [] };
  return { teach, blocked: false, steps: sequence.map((x) => x.trim()) };
}
export function rangeFor(text: string, request: string) {
  const match = lower(request)
    .replace(/[.!?]+$/u, "")
    .match(
      /^(birinci|ikinci|üçüncü|dördüncü|beşinci|altıncı|yedinci|sekizinci|dokuzuncu|onuncu|\d+) paragraftan (başlığın|metnin|paragrafın) sonuna kadar seç$/u,
    );
  if (!match) return;
  const paragraphs = [
    ...text.matchAll(/(?:^|\n\s*\n)([^\n][\s\S]*?)(?=\n\s*\n|$)/gu),
  ];
  const index = [
    "",
    "birinci",
    "ikinci",
    "üçüncü",
    "dördüncü",
    "beşinci",
    "altıncı",
    "yedinci",
    "sekizinci",
    "dokuzuncu",
    "onuncu",
  ].indexOf(match[1]);
  const item = paragraphs[(index < 0 ? Number(match[1]) : index) - 1];
  if (!item) throw "Paragraf bulunamadı.";
  const start = item.index! + item[0].length - item[1].length;
  const heading = /^#{1,6} .+$/mu.exec(text.slice(start));
  if (match[2] === "başlığın" && !heading)
    throw "Sonraki Markdown başlığı bulunamadı.";
  const end =
    match[2] === "metnin"
      ? text.length
      : match[2] === "başlığın"
        ? start + heading!.index + heading![0].length
        : start + item[1].length;
  return { start, end };
}

export function circuit() {
  const state = new Map<
    string,
    { errors: number; until: number; probing: boolean }
  >();
  return {
    check(id: string, now = Date.now()) {
      const r = state.get(id);
      if (!r || r.errors < 3) return;
      if (now < r.until || r.probing)
        throw "Sağlayıcı art arda hata verdi. Bir dakika sonra tekrar dene.";
      r.probing = true;
    },
    end(id: string, failed: boolean, now = Date.now()) {
      if (!failed) {
        state.delete(id);
        return;
      }
      state.set(id, {
        errors: (state.get(id)?.errors ?? 0) + 1,
        until: now + 60000,
        probing: false,
      });
    },
  };
}
export function repeated(history: string[], key: string) {
  const list = [...history.slice(-11), key];
  return [1, 2, 3, 4].some(
    (size) =>
      list.length >= size * 3 &&
      list
        .slice(-size * 2)
        .every((v, i) => v === list[list.length - 3 * size + i]),
  );
}
export function variables(a: string, b: string) {
  const left = a.trim().split(/\s+/),
    right = b.trim().split(/\s+/);
  if (left.length > 128 || right.length > 128)
    throw "Örnek başına en çok 128 sözcük kullan.";
  const table = Array.from(
    { length: left.length + 1 },
    () => new Uint16Array(right.length + 1),
  );
  for (let i = left.length - 1; i >= 0; i--)
    for (let j = right.length - 1; j >= 0; j--)
      table[i][j] =
        left[i] === right[j]
          ? 1 + table[i + 1][j + 1]
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const result: string[] = [];
  let i = 0,
    j = 0,
    n = 0,
    changed = false;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      result.push(left[i++]);
      j++;
      changed = false;
      continue;
    }
    if (!changed) result.push("{alan" + ++n + "}");
    changed = true;
    if (
      j === right.length ||
      (i < left.length && table[i + 1][j] >= table[i][j + 1])
    )
      i++;
    else j++;
  }
  return result.join(" ");
}
