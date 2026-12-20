import { ui } from "./locale";
import { activities } from "./workload";
import { z } from "zod";
import { anchor, chooseSource } from "./anchors";
import { guardAction } from "./outcomes";
import { useState, useEffect } from "react";
import {
  desk,
  selectDeskWindow,
  rememberField,
  rememberDeskTarget,
  settings,
  matches,
  iconDifference,
  translate,
  type DeskRow,
} from "./desktopVoice";
export { desktopVoice } from "./desktopVoice";
const sections = {
  windows: "Pencereler",
  capabilities: "Yetenek haritası",
  store: "Mağaza",
  sessions: "Ses",
  printers: "Yazıcılar",
  startup: "Başlangıç",
  performance: "Kaynaklar",
  restart: "Yeniden başlatma kontrolü",
  usb: "USB",
};
const actions: Record<string, string> = {
  retry: "Yazdırmayı tekrarla",
  eject: "Güvenle çıkar",
  locks: "Kilitli dosyaları bul",
  route: "Çıkışı değiştir",
  open: "Varsayılan uygulamayla aç",
  launch: "Paketi aç",
  invoke: "Etkinleştir",
  write: "Boş alana yaz ve doğrula",
  volume: "Sesi ayarla",
  recover: "Ana ekrana getir",
  pin: "10 sn üstte tut",
  activate: "Pencereye geç",
  locate: "Nerede?",
  controls: "Komut kataloğu",
  icon: "Simgeleri tara",
  folder: "Bırakma iznini denetle",
  dropcheck: "Dosyayla bırakmayı sına",
  disk: "Alt klasörleri ölç",
  scroll: "Kaydırarak ara",
  ready: "Hazır olana kadar bekle",
  grid: "Izgara",
};
export default function Desktop() {
  const [rows, list] = useState<DeskRow[]>([]),
    [kind, mode] = useState(""),
    [windowRow, select] = useState<DeskRow>(),
    [busy, wait] = useState(false),
    [pin, setPin] = useState(false),
    [status, notify] = useState(
      "Yalnız seçtiğin Windows bilgileri yerel olarak incelenir.",
    ),
    [search, query] = useState(""),
    [path, enter] = useState(""),
    [draft, type] = useState(""),
    [source, setSource] = useState(""),
    [output, chooseOutput] = useState("default"),
    [level, volume] = useState("30"),
    [refHash, match] = useState(""),
    [zone, region] = useState("");
  useEffect(() => {
    function clear() {
      list([]);
      select(undefined);
      match("");
      query("");
      enter("");
      setPin(false);
      setSource("");
      type("");
      mode("");
    }
    window.addEventListener("talon-lock", clear);
    return () => window.removeEventListener("talon-lock", clear);
  }, []);
  async function run(op: string, arg = "", param = "", label = "") {
    if (busy) return;
    if (
      [
        "invoke",
        "write",
        "open",
        "launch",
        "route",
        "volume",
        "retry",
        "eject",
        "pin",
        "recover",
        "scroll",
        "icon",
      ].includes(op) &&
      !confirm(actions[op] + " · " + (label || arg) + "?")
    )
      return;
    wait(true);
    notify("Windows yanıtı bekleniyor…");
    try {
      if (op === "controls" && arg) {
        const note = await selectDeskWindow(arg);
        if (note !== "Pencere seçildi.") {
          notify(note);
          return;
        }
      }
      const actual = () => desk(op, arg, param, pin && windowRow?.id === arg);
      const result = ["invoke", "write", "retry", "eject", "route"].includes(op)
        ? await guardAction(
            actions[op],
            [
              arg,
              op === "write"
                ? z
                    .object({ id: z.string().max(4096) })
                    .parse(JSON.parse(param)).id
                : param,
            ],
            actual,
            (r) => r.note.includes("belirsiz"),
          )
        : await actual();
      notify(result.summary ? result.note + " " + result.summary : result.note);
      if (op === "write") type("");
      if (
        op === "invoke" &&
        rows.some(
          (r) => (r.role === "Edit" || r.role === "Document") && r.id === param,
        ) &&
        ["Metin alanı seçildi.", "Odak isteği gönderildi."].includes(
          result.note,
        )
      )
        rememberField(arg, param);
      if (
        op === "invoke" &&
        /^(Öğe seçimi istendi|Menünün açılması istendi|Durum değişikliği istendi|Tek etkinleştirme isteği gönderildi|Metin alanı seçildi)/.test(
          result.note,
        )
      )
        rememberDeskTarget(arg, param, true);
      if (op === "locate" && result.note === "Hedef gösterildi.")
        rememberDeskTarget(arg, param);
      if (
        ![
          "route",
          "settings",
          "activate",
          "open",
          "launch",
          "recover",
          "pin",
          "locate",
          "grid",
          "folder",
          "write",
          "invoke",
        ].includes(op)
      ) {
        list(result.rows);
        chooseOutput("default");
        mode(op === "volume" ? "sessions" : op);
        query("");
        if (op === "windows") {
          select(undefined);
          region("");
        }
      }
    } catch (e) {
      notify(typeof e === "string" ? e : "İşlem tamamlanamadı.");
    } finally {
      wait(false);
    }
  }
  const controls =
    !!windowRow && ["icon", "controls", "scroll", "ready"].includes(kind);
  const outputs = rows.filter((r) => r.role === "Output");
  const filtered = matches(
    rows.filter((r) => r.role !== "Output"),
    search,
  )
    .map((r) => ({
      ...r,
      diff: refHash && r.hash ? iconDifference(refHash, r.hash) : 999,
    }))
    .sort((a, b) => a.diff - b.diff);
  function button(op: string, arg = "", param = "", label = "") {
    return (
      <button
        key={op}
        type="button"
        onClick={() => void run(op, arg, param, label)}
      >
        {actions[op]}
      </button>
    );
  }
  return (
    <fieldset className="grid gap-3 min-w-0" disabled={busy}>
      <legend>{ui("Windows araçları")}</legend>
      <div className="flex flex-wrap gap-2">
        {Object.entries(sections).map(([op, label]) => (
          <button
            key={op}
            type="button"
            aria-pressed={kind === op}
            onClick={() => {
              select(undefined);
              type("");
              void run(op);
            }}
          >
            {ui(label)}
          </button>
        ))}
      </div>
      {kind === "restart" && (
        <section className="grid gap-2">
          <p>
            {ui(
              "Risk varsa Talon, normal kapatma ve yeniden başlatma isteklerini 10 dakika erteler. Windows’ta zorla devam edilebilir. Talon kapanınca koruma biter.",
            )}{" "}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    ui(
                      "Engeller yeniden denetlensin ve risk varsa 10 dakika koruma açılsın mı?",
                    ),
                  )
                )
                  void run(
                    "restart",
                    "protect",
                    activities().length ? "busy" : "",
                  );
              }}
            >
              {ui("Yeniden denetle ve risk varsa koru")}{" "}
            </button>
            <button
              type="button"
              onClick={() => void run("restart", "release")}
            >
              {ui("Korumayı kaldır")}{" "}
            </button>
          </div>
        </section>
      )}
      <details>
        <summary>{ui("Ayar sayfaları ve ses çıkışı")}</summary>
        <p>{ui("Uygulama başına çıkışı Windows ses karıştırıcısında seç.")}</p>
        <div className="flex flex-wrap gap-2">
          {Object.entries(settings).map(([label, target]) => (
            <button
              key={target}
              type="button"
              onClick={() => void run("settings", target)}
            >
              {ui(label)}
            </button>
          ))}
        </div>
      </details>
      <details>
        <summary>{ui("Dosya ve disk")}</summary>
        <label>
          {ui("Yerel tam yol")}{" "}
          <input value={path} onChange={(e) => enter(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-2">
          {["open", "folder", "disk"].map((op) => button(op, path))}
        </div>
        <label>
          {ui("Yukarıdaki klasöre bırakılacak dosyanın tam yolu")}{" "}
          <input value={source} onChange={(e) => setSource(e.target.value)} />
        </label>
        {path && source && button("dropcheck", path, source)}
        <details>
          <summary>{ui("Dosya referansı")}</summary>
          <p>
            {ui(
              "Üst kutudaki dosyayı referans olarak kaydet. Ardından üst kutuya kopyalanacak dosyanın tam yolunu gir. Birden fazla kayıt varsa son 12 referanstan birini seç.",
            )}{" "}
          </p>
          {[
            ["save", "Referansı kaydet"],
            ["select", "Bunu kaynak seç"],
            ["plan", "Referansın yanına kopyala"],
            ["clear", "Tüm referansları temizle"],
          ].map(([action, label]) => (
            <button
              key={action}
              disabled={busy || (!path && action !== "clear")}
              onClick={async () => {
                if (action === "select") {
                  chooseSource(path);
                  notify(
                    "Kaynak seçildi. Dock’ta bunu referansın yanına koy diyebilirsin.",
                  );
                  return;
                }
                wait(true);
                try {
                  notify(await anchor(action, path));
                } catch (e) {
                  notify(String(e));
                } finally {
                  wait(false);
                }
              }}
            >
              {ui(label)}
            </button>
          ))}
        </details>
      </details>
      <p role="status">{status}</p>
      {windowRow && (
        <>
          <strong>{windowRow.name}</strong>
          <label>
            <input
              type="checkbox"
              checked={pin}
              onChange={(e) => setPin(e.target.checked)}
            />
            {ui("Arama, inceleme ve hedef gösterme boyunca üstte tut")}{" "}
          </label>
          <div className="flex flex-wrap gap-2">
            {["activate", "recover", "pin", "controls", "icon"].map((op) =>
              button(op, windowRow.id, "", windowRow.name),
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <label>
              {ui("Izgara yolu")}{" "}
              <input
                value={zone}
                onChange={(e) =>
                  region(e.target.value.replace(/[^1-9]/g, "").slice(0, 4))
                }
              />
            </label>
            {button("grid", windowRow.id, zone)}
            <button
              disabled={busy}
              onClick={() => void run("controls", windowRow.id, "print")}
            >
              {ui("Baskı penceresindeki seçimleri oku")}{" "}
            </button>
          </div>
          <small>
            {ui(
              "Önce boş ızgara göster, ardından 1–9 ile daralt. “Pencereyi seç belge adı” ve “ızgara beş” komutları da desteklenir.",
            )}{" "}
          </small>
        </>
      )}
      {kind === "sessions" && (
        <>
          <label>
            {ui("Uygulama çıkışı")}{" "}
            <select
              value={output}
              onChange={(e) => chooseOutput(e.target.value)}
            >
              <option value="default">{ui("Windows varsayılanı")}</option>
              {outputs.map((d, i) => (
                <option key={d.id} value={d.id}>
                  {i + 1} · {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui("Yeni ses düzeyi %")}
            {level}
            <input
              type="range"
              min="0"
              max="100"
              value={level}
              onChange={(e) => volume(e.target.value)}
            />
          </label>
        </>
      )}
      {(!!rows.length || controls) && (
        <label>
          {ui("Ad veya komut ara")}{" "}
          <input value={search} onChange={(e) => query(e.target.value)} />
        </label>
      )}
      {controls && windowRow && (
        <>
          {rows.some((r) => r.enabled && r.role === "Edit") && (
            <label>
              {ui("Boş alana yazılacak metin · parolaları girme")}{" "}
              <input
                value={draft}
                maxLength={500}
                autoComplete="off"
                onChange={(e) => type(e.target.value)}
              />
            </label>
          )}
          {search && button("scroll", windowRow.id, search, search)}{" "}
          {search && button("ready", windowRow.id, search, search)}
        </>
      )}
      <div
        style={{ maxHeight: 340, overflow: "auto", overflowWrap: "anywhere" }}
      >
        {filtered.map((r, i) => (
          <div key={r.id + i} className="grid gap-2 py-2">
            <strong>
              {r.name}
              {controls && translate(r.name) !== r.name.toLowerCase()
                ? " · " + translate(r.name)
                : ""}
            </strong>
            <span>
              {r.details}
              {r.growth !== undefined
                ? " · Fark " + (r.growth / 1048576).toFixed(1) + " MiB"
                : ""}
            </span>
            <div className="flex flex-wrap gap-2">
              {kind === "windows" && (
                <button
                  type="button"
                  onClick={() => {
                    select(r);
                    setPin(false);
                    region("");
                    query("");
                    void run("controls", r.id);
                  }}
                >
                  {ui("Pencereyi incele")}{" "}
                </button>
              )}
              {controls && windowRow && (
                <>
                  {button("locate", windowRow.id, r.id)}
                  {r.enabled && button("invoke", windowRow.id, r.id, r.name)}
                  {r.enabled &&
                    r.role === "Edit" &&
                    draft &&
                    button(
                      "write",
                      windowRow.id,
                      JSON.stringify({ id: r.id, text: draft }),
                      windowRow.name + " · " + r.name + " · " + r.details,
                    )}
                  {r.hash && (
                    <button type="button" onClick={() => match(r.hash ?? "")}>
                      {ui("Benzer simgeler")}{" "}
                      {r.diff < 999 ? " · " + r.diff + " / 240 fark" : ""}
                    </button>
                  )}
                </>
              )}
              {kind === "store" && button("launch", r.id, "", r.name)}
              {kind === "sessions" &&
                button("volume", r.id, level, r.name + " %" + level)}
              {kind === "sessions" &&
                button(
                  "route",
                  r.id,
                  output,
                  r.name +
                    " → " +
                    (outputs.find((d) => d.id === output)?.name ??
                      "Windows varsayılanı"),
                )}
              {kind === "usb" && button("locks", r.id, "", r.name)}
              {kind === "printers" && r.id && button("retry", r.id, "", r.name)}
              {kind === "usb" && button("eject", r.id, "", r.name)}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
