import { askDock } from "./dockQuestion.ts";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
const row = z.object({
  id: z.string(),
  name: z.string(),
  details: z.string(),
  role: z.string().optional(),
  enabled: z.boolean().optional(),
  owners: z.array(z.string().max(4096)).max(8).optional(),
  app: z.string().max(260).optional(),
  height: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  growth: z.number().optional(),
  hash: z.string().optional(),
  range: z.string().max(20).optional(),
});
export type DeskRow = z.infer<typeof row>;
const result = z.object({
  note: z.string(),
  rows: z.array(row),
  summary: z.string().max(400).optional(),
});
export async function desk(op: string, arg = "", param = "", pin = false) {
  if (op === "ready" || op === "scroll") param = searchNames(param).join("\n");
  return result.parse(await invoke("desk", { op, arg, param, pin }));
}
export const settings: Record<string, string> = {
  bluetooth: "bluetooth",
  ekran: "display",
  ses: "sound",
  "ses karıştırıcı": "apps-volume",
  yazıcı: "printers",
  başlangıç: "startupapps",
  güncelleme: "windowsupdate",
  ağ: "network",
  mikrofon: "privacy-microphone",
  depolama: "storagesense",
  "çoklu görev": "multitasking",
};
export function normalize(text: string) {
  return text
    .toLocaleLowerCase("tr")
    .replaceAll("ı", "i")
    .replace(/[.?!]+$/, "")
    .trim();
}
const terms: Record<string, string> = {
  "command palette": "komut paleti",
  "export to pdf": "pdf olarak dışa aktar",
  "export as pdf": "pdf olarak dışa aktar",
  "split view": "bölünmüş görünüm",
  "split editor": "düzenleyiciyi böl",
  "close all tabs": "tüm sekmeleri kapat",
  "reopen closed tab": "kapatılan sekmeyi yeniden aç",
  "new folder": "yeni klasör",
  "open folder": "klasör aç",
  "show in folder": "klasörde göster",
  "show in explorer": "gezginde göster",
  "copy path": "yolu kopyala",
  "copy link": "bağlantıyı kopyala",
  "word wrap": "sözcük kaydırma",
  "status bar": "durum çubuğu",
  "full screen": "tam ekran",
  "keyboard shortcuts": "klavye kısayolları",
  "navigation tree": "gezinti ağacı",
  "navigation pane": "gezinti bölmesi",
  "preview pane": "önizleme bölmesi",
  "details pane": "ayrıntılar bölmesi",
  navigation: "gezinti",
  preview: "önizleme",
  editor: "düzenleyici",
  pane: "bölme",
  "tree view": "gezinti ağacı",
  "more actions": "diğer işlemler",
  "show more options": "daha fazla seçenek göster",
  "save all": "tümünü kaydet",
  "save a copy": "kopyasını kaydet",
  "print setup": "yazdırma ayarları",
  "export as": "farklı dışa aktar",
  "new tab": "yeni sekme",
  "close tab": "sekmeyi kapat",
  "find and replace": "bul ve değiştir",
  "fit to window": "pencereye sığdır",
  zoom: "yakınlaştırma",
  "open recent": "son kullanılanları aç",
  "sort by": "sıralama ölçütü",
  filter: "filtre",
  add: "ekle",
  remove: "kaldır",
  collapse: "daralt",
  expand: "genişlet",
  maximize: "ekranı kapla",
  minimize: "simge durumuna küçült",
  restore: "geri yükle",
  history: "geçmiş",
  save: "kaydet",
  open: "aç",
  file: "dosya",
  view: "görünüm",
  edit: "düzenle",
  export: "dışa aktar",
  print: "yazdır",
  copy: "kopyala",
  paste: "yapıştır",
  settings: "ayarlar",
  delete: "sil",
  close: "kapat",
  help: "yardım",
  search: "ara",
  find: "bul",
  undo: "geri al",
  redo: "yinele",
  new: "yeni",
  insert: "ekle",
  window: "pencere",
  format: "biçim",
  select: "seç",
  more: "diğer",
  preferences: "tercihler",
  options: "seçenekler",
  tools: "araçlar",
  replace: "değiştir",
  refresh: "yenile",
  cancel: "iptal",
  apply: "uygula",
  cut: "kes",
  rename: "yeniden adlandır",
  download: "indir",
  upload: "yükle",
  share: "paylaş",
  properties: "özellikler",
  back: "geri",
  next: "ileri",
  "select all": "tümünü seç",
  "save as": "farklı kaydet",
  "print preview": "baskı önizleme",
  "open file": "dosya aç",
  "new window": "yeni pencere",
  "close window": "pencereyi kapat",
  "find next": "sonrakini bul",
  "zoom in": "yakınlaştır",
  "zoom out": "uzaklaştır",
  "more options": "diğer seçenekler",
  "page setup": "sayfa yapısı",
  shipping: "teslimat",
  billing: "fatura",
  address: "adres",
  city: "şehir",
  as: "olarak",
};
export function translate(name: string) {
  const cleaned = normalize(name.split("\t")[0])
    .replaceAll("&", "")
    .replace(/…$/, "");
  if (Object.hasOwn(terms, cleaned)) return terms[cleaned];
  return cleaned
    .split(/\s+/)
    .map((w) => (Object.hasOwn(terms, w) ? terms[w] : w))
    .join(" ");
}
export function searchNames(term: string) {
  const name = normalize(term.replace(/[\r\n]/g, " "));
  const aliases = Object.entries(terms)
    .filter(([, tr]) => normalize(tr) === name)
    .map(([en]) => en);
  return [name, ...aliases];
}
export function iconDifference(a: string, b: string) {
  const variants = (value: string) =>
    value
      .split("/")
      .slice(0, 3)
      .filter((v) => /^[01]{240}$/u.test(v));
  let best = 999;
  for (const left of variants(a))
    for (const right of variants(b)) {
      let d = 0;
      for (let i = 0; i < 240; i++) if (left[i] !== right[i]) d++;
      best = Math.min(d, best);
    }
  return best;
}
export function matches(rows: DeskRow[], term: string) {
  const q = normalize(term);
  const exact = rows.filter(
    (r) => normalize(r.name) === q || normalize(translate(r.name)) === q,
  );
  if (q && exact.length) return exact;
  const group = rows.filter((r) => {
    const matchesText = normalize(
      [r.name, r.details, translate(r.name)].join(" "),
    ).includes(q);
    if (matchesText || r.role !== "Edit") return matchesText;
    const parent = r.details.split("·").slice(1).join(" ").trim();
    if (!parent) return false;
    return parent.split("›").some((section) => {
      const prefix = normalize(translate(section.trim()));
      const label = normalize(translate(r.name)).replace(/:$/, "");
      const suffix = label === "şehir" ? "şehri" : label + "i";
      return (
        prefix &&
        label &&
        [prefix + " " + label, prefix + " " + suffix].includes(q)
      );
    });
  });
  const rel = q.match(
    /^(\d+|\p{L}+) satirin (?:en (sağ|sol)(?:indaki|daki)|(?:soldan |sağdan )?(\d+|\p{L}+) sütun(?:daki|undaki|unda)) (.+)$/u,
  );
  if (!rel) return group;
  const ordinal = (v: string) =>
    Number(v) ||
    [
      "",
      "birinci",
      "ikinci",
      "üçüncü",
      "dördüncü",
      "beşinci",
      "altinci",
      "yedinci",
      "sekizinci",
      "dokuzuncu",
      "onuncu",
    ].indexOf(v);
  const idx = ordinal(rel[1]);
  const found = rows
    .filter(
      (r) =>
        (normalize(r.name).includes(rel[4]) ||
          normalize(translate(r.name)).includes(rel[4])) &&
        r.x !== undefined,
    )
    .sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  const lines: DeskRow[][] = [];
  for (const r of found) {
    const last = lines.at(-1);
    if (
      last &&
      Math.abs((last[0].y ?? 0) - (r.y ?? 0)) <=
        Math.max(7, Math.min(last[0].height ?? 14, r.height ?? 14) / 2)
    )
      last.push(r);
    else lines.push([r]);
  }
  const line = (lines[idx - 1] ?? []).sort(
    (a, b) =>
      ((a.x ?? 0) - (b.x ?? 0)) *
      (rel[2] === "sağ" || q.includes(" sağdan ") ? -1 : 1),
  );
  const columns = [...new Set(line.map((r) => r.x))];
  return line.filter((r) => r.x === columns[rel[3] ? ordinal(rel[3]) - 1 : 0]);
}
export function nextDeskRow(rows: DeskRow[], anchor: string, offset: number) {
  const row = rows.find((r) => r.id === anchor);
  if (!row || row.x === undefined || row.y === undefined || !offset) return;
  const col = rows
    .filter(
      (r) =>
        r.x !== undefined &&
        r.y !== undefined &&
        r.role === row.role &&
        Math.abs(r.x - (row.x ?? 0)) <= 8,
    )
    .sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  const group: DeskRow[][] = [];
  for (const r of col) {
    const end = group.at(-1);
    if (end && Math.abs((end[0].y ?? 0) - (r.y ?? 0)) <= 7) end.push(r);
    else group.push([r]);
  }
  const at = group.findIndex((g) => g.includes(row));
  const dest = group[at + offset];
  return at >= 0 && group[at].length === 1 && dest?.length === 1
    ? dest[0]
    : undefined;
}
let prior = "",
  priorField = "",
  currentField = "",
  last = "",
  expires = 0;
export async function selectDeskWindow(id: string, activate = false) {
  if (expires < Date.now()) reset();
  const from = target;
  const previousField = currentField;
  let saved = "";
  if (from && from !== id) {
    const fallback = currentField.startsWith("{")
      ? row.pick({ id: true }).parse(JSON.parse(currentField)).id
      : currentField;
    const snapshot = await desk("bookmark", from, fallback).catch(() => null);
    const field = snapshot?.rows[0];
    if (field && snapshot?.rows.length === 1) {
      saved = field.range
        ? JSON.stringify({ id: field.id, range: field.range })
        : field.id;
    }
    if (target !== from || expires < Date.now())
      return "Pencere değişti. Yeniden seç.";
  }
  if (activate) {
    const response = await desk("activate", id);
    if (response.note !== "Pencere seçildi.") return response.note;
  }
  if (target !== from || currentField !== previousField)
    return "Pencere değişti. Yeniden seç.";
  if (from && from !== id) currentField = saved;
  deskWindow(id);
  return "Pencere seçildi.";
}
function deskWindow(id: string) {
  if (expires < Date.now()) reset();
  if (target !== id) {
    const restored = id === prior ? priorField : "";
    priorField = currentField;
    currentField = restored;
    prior = target;
    target = id;
    region = "";
    last = "";
  }
  expires = Date.now() + 5 * 60_000;
}
export function rememberField(id: string, field: string) {
  deskWindow(id);
  currentField = field;
}
let repeatInvoke = false;
export function rememberDeskTarget(
  id: string,
  control: string,
  activated = false,
) {
  deskWindow(id);
  last = control;
  repeatInvoke = activated;
}
let target = "",
  region = "";
function reset() {
  priorField = currentField = "";
  prior = "";
  last = "";
  target = "";
  region = "";
}
if (typeof window !== "undefined") window.addEventListener("talon-lock", reset);
function chosenField() {
  return currentField.startsWith("{")
    ? row.pick({ id: true }).parse(JSON.parse(currentField)).id
    : currentField;
}
export async function writeDictation(text: string) {
  if (expires < Date.now()) reset();
  if (!target || !currentField)
    return "Bilgisayar bölümünde bir pencere ve boş metin alanı seç.";
  if (!text.trim() || text.length > 500 || /\p{C}/u.test(text))
    return "Dikte için tek satırda en çok 500 karakter kullan.";
  const dest = target,
    id = chosenField();
  const { rows } = await desk("controls", dest);
  const fields = rows.filter(
    (r) => r.role === "Edit" && r.id === id && r.enabled,
  );
  if (
    fields.length !== 1 ||
    target !== dest ||
    chosenField() !== id ||
    Date.now() > expires
  )
    return "Seçili alan değişti. Yeniden seç.";
  if (
    !(await askDock(
      [
        "Yalnız boş alana yazılsın mı?",
        dest.split("|").slice(2).join("|"),
        fields[0].name,
        fields[0].details,
        text,
      ].join("\n"),
    ))
  )
    return "Dikte iptal edildi.";
  const { guardAction } = await import("./outcomes");
  const result = await guardAction(
    "Boş alana yaz ve doğrula",
    [dest, id],
    () => {
      if (target !== dest || chosenField() !== id || Date.now() > expires)
        throw "Dikte hedefi değişti.";
      return desk("write", dest, JSON.stringify({ id, text }));
    },
    (r) => r.note.includes("belirsiz"),
  );
  return result.note;
}
export async function desktopVoice(
  text: string,
  activate?: (id: string, row: DeskRow) => Promise<string>,
): Promise<string | null> {
  if (expires < Date.now()) reset();
  const t = normalize(text);
  const selection = t.match(
    /^alanda (birinci|ikinci|üçüncü|dördüncü|beşinci|altinci|yedinci|sekizinci|dokuzuncu|onuncu|[1-9]\d{0,2}) paragraftan (başliğin|metnin|paragrafin) sonuna kadar seç$/u,
  );
  if (selection) {
    if (!target || !currentField) return "Önce normal metin alanını seç.";
    const index =
      Number(selection[1]) ||
      [
        "",
        "birinci",
        "ikinci",
        "üçüncü",
        "dördüncü",
        "beşinci",
        "altinci",
        "yedinci",
        "sekizinci",
        "dokuzuncu",
        "onuncu",
      ].indexOf(selection[1]);
    const kind =
      selection[2] === "metnin"
        ? "text"
        : selection[2] === "başliğin"
          ? "heading"
          : "paragraph";
    const dest = target,
      id = chosenField();
    if (
      !(await askDock(
        "Seçili alandaki metin bu cihazda incelensin ve aralık seçilsin mi?\n" +
          text,
      ))
    )
      return "İptal edildi.";
    if (dest !== target || chosenField() !== id || Date.now() > expires)
      return "Hedef değişti.";
    return (
      await desk(
        "focus",
        dest,
        JSON.stringify({ id, range: "P:" + index + ":" + kind }),
      )
    ).note;
  }
  if (t === "önceki pencereye dön" || t === "önceki belgeye dön") {
    if (!prior) return "Önce iki pencere seç.";
    const old = prior;
    const note = await selectDeskWindow(old, true);
    if (note === "Pencere seçildi.") {
      if (currentField)
        return note + " " + (await desk("focus", old, currentField)).note;
    }
    return note;
  }
  if (t === "bu pencereyi öne getir" || t === "onu öne getir") {
    if (!target) return "Önce bir pencere seç.";
    return (await desk("activate", target)).note;
  }
  const repeat = t.match(
    /^(?:bir daha(?: ama)?|onu göster)(?: (bir|iki|üç|dört|beş|alti|yedi|sekiz|dokuz|on|[1-9]\d?) satir (aşağida|yukarida))?$/,
  );
  if (repeat && target && last) {
    const { rows } = await desk("controls", target);
    const count =
      Number(repeat[1]) ||
      [
        "",
        "bir",
        "iki",
        "üç",
        "dört",
        "beş",
        "alti",
        "yedi",
        "sekiz",
        "dokuz",
        "on",
      ].indexOf(repeat[1]);
    const item = repeat[1]
      ? nextDeskRow(rows, last, count * (repeat[2] === "yukarida" ? -1 : 1))
      : rows.find((r) => r.id === last);
    if (!item) return "Önceki hedef değişmiş veya tek satır belirlenemedi.";
    if (repeatInvoke && repeat[1] && t.startsWith("bir daha") && activate) {
      const origin = rows.find((r) => r.id === last);
      if (!origin || origin.role !== item.role || !item.enabled || !item.name)
        return "Hedef türü değişti. İşlem yapılmadı.";
      const id = target;
      const result = await activate(id, item);
      if (
        target === id &&
        /^(Öğe seçimi istendi|Menünün açılması istendi|Durum değişikliği istendi|Tek etkinleştirme isteği gönderildi|Metin alanı seçildi)/.test(
          result,
        )
      )
        rememberDeskTarget(id, item.id, true);
      return result;
    }
    const ans = await desk("locate", target, item.id);
    if (ans.note === "Hedef gösterildi.") rememberDeskTarget(target, item.id);
    return ans.note;
  }
  const wait = t.match(/^(.+) hazir olana kadar bekle$/);
  if (wait && target) {
    const a = await desk("ready", target, wait[1]);
    if (a.rows.length === 1) rememberDeskTarget(target, a.rows[0].id);
    return a.note;
  }
  const setting = Object.entries(settings).find(
    ([name]) => normalize(name + " ayarlarını aç") === t,
  );
  if (setting) return (await desk("settings", setting[1])).note;
  if (t === "son pencereye dön") return (await desk("return")).note;
  if (t === "açik pencereleri listele")
    return (
      (await desk("windows")).rows
        .slice(0, 12)
        .map((r, i) => i + 1 + ". " + r.name)
        .join("\n") || "Pencere yok."
    );
  if (t === "bağli iletişim kutusuna geç" || t === "bağli pencereye geç") {
    if (!target) return "Önce belgeyi seç.";
    const all = await desk("windows");
    const tied = all.rows.filter((r) => r.owners?.includes(target));
    if (tied.length !== 1) return "Tek bir bağlı pencere bulunamadı.";
    return selectDeskWindow(tied[0].id, true);
  }
  if (t.startsWith("pencereleri listele ")) {
    const app = t.slice("pencereleri listele ".length);
    return (
      (await desk("windows")).rows
        .filter((r) => normalize(r.app ?? "") === app)
        .map((r) => r.name)
        .join("\n") || "Bu uygulamada açık belge bulunamadı."
    );
  }
  if (t.startsWith("bölmeyi göster ") && target) {
    const group = (await desk("controls", target)).rows.filter((r) =>
      ["Pane", "Tree", "Group", "Document", "ToolBar", "TabItem"].includes(
        r.role ?? "",
      ),
    );
    const list = matches(group, t.slice("bölmeyi göster ".length));
    if (list.length !== 1) return "Tek bir bölme bulunamadı.";
    return (await desk("locate", target, list[0].id)).note;
  }
  if (t.startsWith("pencereye geç ") || t.startsWith("pencereyi seç ")) {
    const name = t.split(" ").slice(2).join(" ");
    const all = (await desk("windows")).rows;
    const exact = all.filter((r) => normalize(r.name) === name);
    const list = exact.length
      ? exact
      : all.filter(
          (r) =>
            name &&
            (normalize(r.name).includes(name) ||
              normalize((r.app ?? "") + " " + r.name).includes(name)),
        );
    if (list.length !== 1) return "Tek bir belge adı seç.";
    return selectDeskWindow(list[0].id, true);
  }
  const grid = t.match(
    /^izgara(?: ([1-9]|bir|iki|üç|dört|beş|alti|yedi|sekiz|dokuz))?$/,
  );
  if (grid) {
    if (!target) return "Önce pencereyi seç ve belge adını söyle.";
    region = grid[1]
      ? region +
        (Number(grid[1]) ||
          [
            "",
            "bir",
            "iki",
            "üç",
            "dört",
            "beş",
            "alti",
            "yedi",
            "sekiz",
            "dokuz",
          ].indexOf(grid[1]))
      : "";
    return (await desk("grid", target, region)).note;
  }
  if (t.endsWith(" nerede") && target) {
    const answer = await desk("controls", target);
    const list = matches(answer.rows, t.slice(0, -7));
    if (list.length !== 1) return "Tek bir hedef seçilemedi.";
    const ans = await desk("locate", target, list[0].id);
    if (ans.note === "Hedef gösterildi.")
      rememberDeskTarget(target, list[0].id);
    return ans.note;
  }
  return null;
}
