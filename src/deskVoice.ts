import { askDock } from "./dockQuestion";
import { noteStep } from "./demo";
import { guardAction } from "./outcomes";
import { invoke } from "@tauri-apps/api/core";
import { commands, normalize, local } from "./commands";
import { planSpeech, revised, repeated } from "./strategy";
const actions: Record<string, string> = {
  "Not Defteri’ni aç": "notepad",
  "Hesap makinesini aç": "calc",
};
let held = false,
  history: string[] = [],
  last = 0,
  previous = "";
export async function guided(
  raw: string,
  browser: boolean,
  valid: () => boolean,
  narrate?: (reason: string) => Promise<void>,
  checkpoint?: (
    steps: string[],
    completed: number,
    inFlight: boolean,
  ) => Promise<void>,
) {
  const preview =
    /^(?:sadece göster|çalıştırmadan göster|önizle)(?:[ ,:]+|$)/u.test(
      raw.trim().toLocaleLowerCase("tr-TR"),
    );
  const input = preview
    ? raw
        .trim()
        .toLocaleLowerCase("tr-TR")
        .replace(/^(?:sadece göster|çalıştırmadan göster|önizle)[ ,:]*/u, "")
    : raw;
  const fixed = revised(input);
  if (fixed !== input && planSpeech(input).blocked)
    return "İşlem iptal edildi.";
  const plan = planSpeech(fixed);
  if (plan.blocked) return "Olumsuz ifade algılandı. İşlem yapılmadı.";
  if ("transfer" in plan) {
    if (!preview && !browser) throw "Tarayıcı izni kapalı.";
    const instruction =
      "1. Talon uzantısında bağlantıyı seç ve İndir ve incele düğmesine bas. 2. İndirme tamamlanınca dosyayı kontrol edip açmayı onayla. Paylaşma, gönderme ve silme kapalı.";
    if (!preview && valid()) {
      let code: string;
      try {
        code = await invoke<string>("queue_transfer");
      } catch (error) {
        return (
          (typeof error === "string" ? error : "Sesli aktarım kurulamadı.") +
          " " +
          instruction
        );
      }
      if (!valid()) {
        await invoke("cancel_transfer");
        return "İptal edildi.";
      }
      const message =
        "İndir ve incele · " +
        code +
        " · 60 saniye içinde bağlı sekmede Talon uzantısını açıp aynı kodu doğrula. Paylaşım kapalı.";
      await narrate?.(
        "İndir ve incele. Talon uzantısını açıp ekrandaki kodu doğrula.",
      );
      return message;
    }
    return (
      (preview ? "Önizleme · " : "Bağlantı seçimi bekleniyor · ") + instruction
    );
  }
  const steps = plan.steps.map(normalize);
  if (steps.length === 1 && !plan.teach && !preview) return null;
  const translated = steps.map((s) => ({
    name: s,
    desktop:
      /^(?:pencereyi seç .+|pencereye geç .+|pencereleri listele(?: .+)?|bölmeyi göster .+|.+ nerede|ızgara(?: [1-9])?|önceki pencereye dön)$/u.test(
        s,
      ),
    nav: Object.hasOwn(commands, s) ? commands[s] : undefined,
    tool: actions[local(s)],
  }));
  if (translated.some((x) => !x.nav && !x.tool && !x.desktop))
    throw "Dizide desteklenmeyen bir adım var. Hiçbiri uygulanmadı.";
  const reasons: Record<string, string> = {
    down: "Alt bölümdeki içeriği görmek için Page Down",
    up: "Üst bölüme dönmek için Page Up",
    new: "Boş bir sekme açmak için Ctrl+T",
    next: "Sonraki sekmeye geçmek için Ctrl+Tab",
    previous: "Önceki sekmeye geçmek için Ctrl+Shift+Tab",
    zoomIn: "Yazıları büyütmek için Ctrl ve artı",
    zoomOut: "Daha çok içerik görmek için Ctrl ve eksi",
    back: "Önceki sayfaya dönmek için Alt ve sol ok",
    forward: "Sonraki sayfaya gitmek için Alt ve sağ ok",
    home: "Başlangıca gitmek için Ctrl+Home",
    end: "Sayfa sonuna gitmek için Ctrl+End",
    reset: "Ölçeği sıfırlamak için Ctrl+0",
    refresh: "İçeriği yenilemek için F5",
    calc: "Hesaplama için Windows Hesap Makinesi",
    notepad: "Düz metin yazmak için Windows Not Defteri",
  };
  const explainDesktop = (s: string) =>
    s.endsWith(" nerede") || s.startsWith("bölmeyi göster")
      ? "Denetimi tıklamadan yerini göstereceğim."
      : s.startsWith("ızgara")
        ? "Seçili pencereyi dokuz bölgeye ayıracağım."
        : s.startsWith("pencereleri listele")
          ? "Belgeyi seçebilmen için açık pencereleri listeleyeceğim."
          : "Diğer adımlar doğru belgede çalışsın diye pencereye geçeceğim.";
  const explain = (x: (typeof translated)[number]) =>
    x.name +
    " · " +
    (x.desktop
      ? explainDesktop(x.name)
      : reasons[x.nav || x.tool] || "Tarayıcı komutu");
  if (preview)
    return (
      "Önizleme · İşlem uygulanmadı\n" +
      translated.map((x, i) => i + 1 + ". " + explain(x)).join("\n")
    );
  if (translated.some((x) => x.nav) && !browser) throw "Tarayıcı izni kapalı.";
  if (held) return "Önceki işlem sürüyor.";
  if (!(await askDock("Sırayla çalıştırılsın mı?\n" + steps.join("\n"))))
    return "İptal edildi.";
  held = true;
  try {
    let n = 0;
    const seen: string[] = [];
    for (const x of translated) {
      if (!valid()) break;
      if (repeated(seen, x.name))
        return "Tekrarlanan adım durduruldu · " + x.name;
      seen.push(x.name);
      if (plan.teach) await narrate?.(explain(x));
      if (!valid()) break;
      if (plan.teach && !(await askDock(explain(x) + "\nDevam edilsin mi?")))
        break;
      if (!valid()) break;
      await checkpoint?.(steps, n, true);
      if (!valid()) break;
      if (x.desktop) {
        const { desktopVoice } = await import("./desktopVoice");
        if (!valid()) break;
        const reply = await desktopVoice(x.name);
        if (
          !reply ||
          !/^(Pencere seçildi|Hedef gösterildi|Izgara)/u.test(reply)
        )
          return reply ?? "Masaüstü adımı çalışmadı.";
        n++;
        await checkpoint?.(steps, n, false);
        continue;
      }
      const verified = x.nav
        ? await invoke<boolean>("navigate", { action: x.nav, verify: true })
        : await invoke("launch", { tool: x.tool }).then(() => false);
      if (!valid()) break;
      if (
        verified !== true &&
        !(await askDock(
          "Adım " +
            (n + 1) +
            " · " +
            x.name +
            "\nKomut iletildi. Sonuç otomatik doğrulanamadı. Beklediğin sonucu gördün mü? İptal edersen işlem tekrarlanmadan durulur.",
        ))
      )
        throw "Sonuç belirsiz. Hedefi kontrol edip görev geçmişinden devam et.";
      if (!valid()) break;
      noteStep(x.nav ? "nav_" + x.nav : x.tool);
      n++;
      await checkpoint?.(steps, n, false);
    }
    return n + " / " + translated.length + " adım uygulandı.";
  } finally {
    held = false;
  }
}
export async function navigation(action: string, link?: string) {
  const now = Date.now(),
    key = JSON.stringify([action, link]);
  if (held || (previous === key && now - last < 1000))
    throw "Yinelenen istek bekletildi.";
  if (now - last > 10000) history = [];
  if (
    repeated(history, key) &&
    !(await askDock("Aynı gezinme dizisi tekrarlandı. Devam edilsin mi?"))
  )
    throw "Tekrar durduruldu.";
  history = [...history.slice(-10), key];
  previous = key;
  held = true;
  try {
    const actual = () => invoke("navigate", { action, link });
    if (link)
      await guardAction("Tarayıcı seçimi", [action, link], actual, () => false);
    else {
      await actual();
      noteStep("nav_" + action);
    }
  } finally {
    last = Date.now();
    held = false;
  }
}
