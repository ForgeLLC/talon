const units = new Map(
  "sıfır bir iki üç dört beş altı yedi sekiz dokuz"
    .split(" ")
    .map((v, i) => [v, i]),
);
const tens = new Map(
  "on yirmi otuz kırk elli altmış yetmiş seksen doksan"
    .split(" ")
    .map((v, i) => [v, (i + 1) * 10]),
);
const powers = new Map([
  ["bin", 1000],
  ["milyon", 1e6],
  ["milyar", 1e9],
]);
const months =
  "ocak şubat mart nisan mayıs haziran temmuz ağustos eylül ekim kasım aralık".split(
    " ",
  );
function parseNumber(tokens: string[]) {
  const groups: string[] = [];
  let block = 0,
    sum = 0,
    last = Infinity;
  const flush = () => {
    groups.push(String(sum + block));
    sum = block = 0;
    last = Infinity;
  };
  for (const word of tokens) {
    const unit = units.get(word),
      ten = tens.get(word),
      power = powers.get(word);
    if (unit !== undefined) {
      if (block % 10 !== 0) flush();
      if (unit === 0) {
        if (sum || block) flush();
        groups.push("0");
      } else block += unit;
    } else if (ten !== undefined) {
      if (block % 100 !== 0) flush();
      block += ten;
    } else if (word === "yüz") {
      if (block >= 10) flush();
      block = (block || 1) * 100;
    } else if (power) {
      if (power >= last) flush();
      sum += (block || 1) * power;
      block = 0;
      last = power;
    }
  }
  if (block || sum) flush();
  const digits = groups.join("");
  if (/^0?5\d{9}$/.test(digits)) return digits;
  return groups.join(" ");
}
export function spokenNumbers(text: string) {
  const parts = text.split(/(\s+|[.,:;!?])/u);
  const normalize = (w: string) => w.toLocaleLowerCase("tr-TR");
  const numeric = (w: string) =>
    units.has(w) || tens.has(w) || powers.has(w) || w === "yüz";
  const result: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = normalize(parts[i]);
    if (!numeric(w)) {
      result.push(parts[i]);
      continue;
    }
    const group = [w];
    let j = i;
    while (
      /\s/u.test(parts[j + 1] || "") &&
      numeric(normalize(parts[j + 2] || ""))
    ) {
      group.push(normalize(parts[j + 2]));
      j += 2;
    }
    const next = normalize(parts[j + 2] || "");
    if (
      group.length === 1 &&
      ["bir", "yüz"].includes(w) &&
      !months.includes(next) &&
      ![
        "lira",
        "kuruş",
        "tl",
        "dolar",
        "euro",
        "avro",
        "adet",
        "tane",
      ].includes(next)
    )
      result.push(parts[i]);
    else result.push(parseNumber(group));
    i = j;
  }
  return result
    .join("")
    .replace(
      /(\d{1,2})\s+(\p{L}+)\s+(\d{4})(?!\d)/gu,
      (match: string, day: string, name: string, year: string) => {
        const month = months.indexOf(normalize(name)) + 1;
        return month
          ? day.padStart(2, "0") +
              "." +
              String(month).padStart(2, "0") +
              "." +
              year
          : match;
      },
    )
    .replace(
      /(\d+)\s+(?:lira|TL)\s+(\d{1,2})\s+kuruş/giu,
      (_, lira: string, k: string) => lira + "," + k.padStart(2, "0") + " TL",
    );
}
export function learnedPair(old: string, raw: string) {
  const match = raw
    .trim()
    .match(/^([^=\r\n]{1,90}?) yerine ([^=\r\n]{1,120}?) yaz[.!?]?$/iu);
  if (!match) return null;
  const [, from, to] = match;
  if (from === to) return null;
  const lines = old
    .split("\n")
    .filter(
      (line) =>
        line.trim() &&
        line.split("=")[0].trim().toLocaleLowerCase("tr") !==
          from.toLocaleLowerCase("tr"),
    );
  const dictionary = [from + "=" + to, ...lines].join("\n");
  return dictionary.length <= 2400 && lines.length < 100
    ? { from, to, dictionary }
    : null;
}
export function splitPartial(before: string, current: string) {
  const previous = before.split(/\s+/u),
    tokens = current.split(/\s+/u);
  let i = 0;
  while (i < tokens.length - 1 && tokens[i] === previous[i]) i++;
  return {
    stable: tokens.slice(0, i).join(" "),
    pending: tokens.slice(i).join(" "),
  };
}
export function captionIndex(
  text: string,
  cues: [number, number][],
  time: number,
  duration: number,
) {
  const at =
    cues.findLast((c) => c[0] <= time)?.[1] ??
    (cues.length ? 0 : (text.length * time) / duration);
  const index = text.slice(0, Math.floor(at)).match(/\S+\s+/gu)?.length ?? 0;
  return Math.min(index, text.trim().split(/\s+/u).length - 1);
}

export function matchesEcho(
  frame: Float32Array,
  reference: Float32Array,
  end: number,
) {
  if (frame.length !== 512 || end < 512) return false;
  let own = 0;
  for (let j = 0; j < 512; j += 8) own += frame[j] ** 2;
  if (own < 0.0001) return false;
  const first = Math.max(0, end - 512 - 5600),
    last = Math.min(reference.length - 512, end - 512 + 320);
  for (let i = first; i <= last; i++) {
    let dot = 0,
      other = 0;
    for (let j = 0; j < 512; j += 8) {
      const value = reference[i + j];
      dot += value * frame[j];
      other += value * value;
    }
    if (other > 0.0001 && dot * dot > 0.62 * other * own) return true;
  }
  return false;
}
export function speechChunk(input: string) {
  const start = input.slice(0, 320);
  let cut = start.length;
  if (input.length > 320) {
    const lastBreak = Math.max(start.lastIndexOf(" "), start.lastIndexOf("\n"));
    if (lastBreak > 0) cut = lastBreak;
    if (/^[\uD800-\uDBFF]$/u.test(start[cut - 1])) cut--;
  }
  return {
    text: input.slice(0, cut).trim(),
    rest: input.slice(cut).trimStart(),
  };
}

// A WAV cue chunk can label word onsets in PCM sample frames.
// Ambiguous, missing, out-of-order and extraneous markers remain estimates.
export function wavWordCues(
  bytes: Uint8Array,
  text: string,
): [number, number][] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsets = Array.from(text.matchAll(/\S+/gu), (m) => m.index);
  const positions: number[] = [];
  let rate = 0,
    frames = 0,
    stride = 0;
  if (
    bytes.length < 44 ||
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645
  )
    return [];
  for (let i = 12; i + 8 <= bytes.length;) {
    const tag = view.getUint32(i),
      size = view.getUint32(i + 4, true);
    i += 8;
    if (i + size > bytes.length) return [];
    if (tag === 0x666d7420 && size >= 16 && view.getUint16(i, true) === 1) {
      rate = view.getUint32(i + 4, true);
      stride = view.getUint16(i + 12, true);
    }
    if (tag === 0x64617461 && stride) frames = Math.floor(size / stride);
    if (tag === 0x63756520) {
      if (
        size !== 4 + 24 * offsets.length ||
        view.getUint32(i, true) !== offsets.length
      )
        return [];
      for (let p = i + 4; p < i + size; p += 24) {
        const n = view.getUint32(p + 20, true);
        if (
          view.getUint32(p + 8) !== 0x64617461 ||
          view.getUint32(p + 12) ||
          view.getUint32(p + 16) ||
          n <= (positions.at(-1) ?? -1)
        )
          return [];
        positions.push(n);
      }
    }
    i += size + (size % 2);
  }
  if (
    !rate ||
    positions.length !== offsets.length ||
    positions.some((n) => n >= frames)
  )
    return [];
  return positions.map((n, j) => [n / rate, offsets[j]]);
}
