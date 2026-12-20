import { ui } from "./locale";
import { copyLink } from "./copyLink";
import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Preferences } from "./preferences";
import {
  restricted,
  comparison,
  tabSchema,
  type TabData,
} from "./screenPolicy";
import "./screenTabs.css";
import { Monitor, AppWindow, ScanText } from "lucide-react";
interface Source {
  key: string;
  title: string;
  preview: string;
}
interface Page extends TabData {
  key: string;
}
interface Props {
  value: Preferences;
  onChange: (value: Preferences) => void;
  runPages?: (text: string) => Promise<string | undefined>;
}
export function ScreenSettings({ value, onChange, runPages }: Props) {
  const [sources, setSources] = useState<Source[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [monitor, setMonitor] = useState(""),
    [status, setStatus] = useState(""),
    [pending, setPending] = useState(false),
    [pages, setPages] = useState<Page[]>([]),
    [answer, setAnswer] = useState("");
  const session = useRef(0);
  const rows = comparison(pages, answer);
  const screen = value.screen;
  function patch(next: Partial<typeof screen>) {
    onChange({ ...value, screen: { ...screen, ...next } });
  }
  async function work(fn: () => Promise<void>) {
    setPending(true);
    setStatus("");
    try {
      await fn();
    } catch (e) {
      setStatus(typeof e === "string" ? e : ui("İşlem tamamlanamadı."));
    } finally {
      setPending(false);
    }
  }
  function clear() {
    session.current++;
    setPages([]);
    setAnswer("");
    setSources([]);
    setSelected([]);
  }
  useEffect(() => {
    window.addEventListener("talon-lock", clear);
    return () => window.removeEventListener("talon-lock", clear);
  }, []);
  if (!value.captureEnabled)
    return <p>{ui("İzin merkezinde ekran erişimi kapalı.")}</p>;
  const displays = sources.filter((i) => i.key.startsWith("m:")),
    windows = sources.filter((i) => i.key.startsWith("w:")),
    current = windows.find((i) => i.key === screen.source);
  async function refresh() {
    const active = session.current;
    const list = await invoke<Source[]>("sources");
    if (active !== session.current) return;
    setSources(list);
    setSelected([]);
    setMonitor(list[0]?.key || "");
  }
  async function add() {
    if (!current || pages.length >= 3) return;
    const active = session.current;
    const page = tabSchema.parse(
      await invoke("read_tab", { source: current.key }),
    );
    if (active !== session.current) return;
    if (
      restricted(page.url + " " + page.title + " " + page.text, screen.blocked)
    )
      throw "Hassas içerik algılandı.";
    if (!page.text.trim() && !page.fields.length)
      throw "Bu sekmede erişilebilir içerik yok.";
    setPages((prev) => [
      ...prev,
      { ...page, key: current.key, text: page.text.slice(0, 4000) },
    ]);
    setAnswer("");
  }
  async function send() {
    if (!runPages) return;
    for (const p of pages) {
      if (
        !/^https?:\/\//i.test(p.url) ||
        !URL.canParse(p.url) ||
        !p.text.trim()
      )
        throw "Her sayfanın tam bağlantısını ve metnini kontrol et.";
      const url = new URL(p.url);
      if (
        url.username ||
        url.password ||
        restricted(p.url + " " + p.text, screen.blocked)
      )
        throw "Bu kaynak paylaşılamıyor.";
    }
    const payload = JSON.stringify(
      pages.map((p, i) => ({ source: i + 1, url: p.url, text: p.text })),
    );
    if (payload.length > 18000) throw "Kaynak metinlerini kısalt.";
    const active = session.current;
    const result = await runPages(payload);
    if (active !== session.current) return;
    if (!result) throw "Yanıt alınamadı. Ekran modelini denetle.";
    setAnswer(result);
  }
  return (
    <div className="voiceGrid">
      <h3 className="wide">{ui("Ekran kaynağı")}</h3>
      <button className="wide" disabled={pending} onClick={() => work(refresh)}>
        <Monitor />
        {ui("Monitör ve pencereleri göster")}{" "}
      </button>
      {screen.source && !sources.some((i) => i.key === screen.source) && (
        <p className="wide">
          {ui(
            "Sabit kaynak seçili. Pencere kapanırsa veya Talon yeniden başlarsa kaynağı yeniden seç.",
          )}{" "}
        </p>
      )}
      {displays.map((d) => (
        <button
          key={d.key}
          style={{
            display: "grid",
            border:
              screen.source === d.key
                ? "2px solid var(--blue)"
                : "2px solid transparent",
          }}
          onClick={() => patch({ source: d.key })}
          aria-pressed={screen.source === d.key}
        >
          {d.preview && (
            <img
              alt={ui("")}
              src={"data:image/jpeg;base64," + d.preview}
              style={{ width: "100%", borderRadius: 8 }}
            />
          )}
          {d.title}
        </button>
      ))}
      <label className="wide">
        {ui("Paylaşılacak kaynak")}{" "}
        <select
          value={screen.source}
          onChange={(e) => patch({ source: e.target.value })}
        >
          <option value="">{ui("Etkin monitör")}</option>
          {screen.source && !sources.some((i) => i.key === screen.source) && (
            <option value={screen.source}>{ui("Sabit kaynak")}</option>
          )}
          {sources.map((i) => (
            <option key={i.key} value={i.key}>
              {i.title}
            </option>
          ))}
        </select>
      </label>
      <p className="wide">
        {ui(
          "Sabit pencere odak değişse bile aynı pencereyi yakalar. Küçültülmüş veya korumalı pencereler boş görünebilir. Monitör paylaşımında diğer pencereler de görünür.",
        )}{" "}
      </p>
      {(
        [
          ["once", "Tek seferlik paylaşım"],
          ["review", "Önce incele ve karart"],
          ["detail", "Küçük yazı için yüksek çözünürlükte alan seç"],
          ["diff", "Değişen alanı kırp"],
        ] as const
      ).map(([key, label]) => (
        <label className="voiceToggle" key={key}>
          <input
            type="checkbox"
            checked={screen[key]}
            onChange={(e) => patch({ [key]: e.target.checked })}
          />
          {ui(label)}
        </label>
      ))}
      <label className="wide">
        {ui("Engellenen alan adları")}{" "}
        <textarea
          rows={3}
          maxLength={2000}
          value={screen.blocked}
          onChange={(e) => patch({ blocked: e.target.value })}
        />
      </label>
      <p className="wide">
        {ui(
          "Chrome’da etkin belgenin adresi doğrulanamazsa paylaşım durur. Diğer uygulamalarda başlık ve görünür metin taranır. Değişim modu ilk kareyi bütün olarak gösterir ve sonraki karede değişiklikleri çevreleyen alanı incelemeye açar.",
        )}{" "}
      </p>
      {windows.length > 0 && (
        <>
          <h3 className="wide">{ui("Pencere düzeni")}</h3>
          <label>
            {ui("Hedef monitör")}{" "}
            <select
              value={monitor}
              onChange={(e) => setMonitor(e.target.value)}
            >
              {displays.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui("Pencereler · en fazla 4")}{" "}
            <select
              multiple
              size={4}
              value={selected}
              onChange={(e) =>
                setSelected(
                  Array.from(e.target.selectedOptions, (o) => o.value).slice(
                    0,
                    4,
                  ),
                )
              }
            >
              {windows.map((w) => (
                <option key={w.key} value={w.key}>
                  {w.title}
                </option>
              ))}
            </select>
          </label>
          <button
            className="wide"
            disabled={!selected.length || pending || !monitor}
            onClick={() =>
              work(async () => {
                await invoke("arrange", { monitor, keys: selected });
                setStatus(ui("Yerleşim uygulandı."));
              })
            }
          >
            <AppWindow />
            {ui("Seçili pencereleri yerleştir")}{" "}
          </button>
          <h3 className="wide">{ui("Sayfa notları")}</h3>
          <p className="wide">
            {ui(
              "Bir Chrome penceresi seç. Karşılaştıracağın her sekmeyi açıp ayrı ekle. Etkin belgenin ilk 4.000 karakteri alınır. Gizli sekmeler okunmaz. Adresin sorgu ve konum bölümleri çıkarılır. Paylaşmadan önce metni kontrol et.",
            )}{" "}
          </p>
          <button
            disabled={
              !current || !value.browser || pending || pages.length >= 3
            }
            onClick={() => work(add)}
          >
            <ScanText />
            {ui("Etkin sekmeyi ekle")}{" "}
          </button>
          <button
            disabled={!pages.length || pending}
            onClick={() => {
              setPages([]);
              setAnswer("");
            }}
          >
            {ui("Temizle")}{" "}
          </button>
          {pages.map((p, i) => (
            <div key={i} className="wide">
              <label>
                {i + 1}. {p.title}
                <input
                  aria-label={"Kaynak adresi " + (i + 1)}
                  value={p.url}
                  readOnly
                />
              </label>
              {p.fields.length > 0 && (
                <details>
                  <summary>{ui("Sayfa alanlarına odaklan")}</summary>
                  <div className="tabFields">
                    {[...new Set(p.fields)].map((name) => (
                      <button
                        key={name}
                        disabled={
                          pending ||
                          p.fields.indexOf(name) !== p.fields.lastIndexOf(name)
                        }
                        onClick={() =>
                          work(async () => {
                            await invoke("focus_field", {
                              source: p.key,
                              url: p.url,
                              name,
                            });
                          })
                        }
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </details>
              )}
              <textarea
                aria-label={"Kaynak metni " + (i + 1)}
                disabled={pending}
                value={p.text}
                maxLength={4000}
                onChange={(e) => {
                  setAnswer("");
                  setPages(
                    pages.map((a, k) =>
                      k === i ? { ...a, text: e.target.value } : a,
                    ),
                  );
                }}
              />
            </div>
          ))}
          {pages.length > 0 && (
            <button
              className="wide"
              disabled={!runPages || pending}
              onClick={() => work(send)}
            >
              {ui("Ekran modeline gönder ve")}{" "}
              {pages.length === 1 ? ui("özetle") : ui("karşılaştır")}
            </button>
          )}
          {!!pages.length && (
            <div className="wide tabResults">
              <h3>
                {answer && rows.every((r) => !r.local)
                  ? ui("Model özeti")
                  : ui("Yerel kaynak alıntıları")}
              </h3>
              <button
                type="button"
                onClick={() => {
                  const text = rows
                    .map((row, i) =>
                      [
                        "[" + (i + 1) + "] " + pages[i].url,
                        row.local ? "Yerel alıntı" : "Model özeti",
                        row.summary,
                      ].join("\r\n"),
                    )
                    .join("\r\n\r\n");
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(
                    new Blob([text], { type: "text/plain;charset=utf-8" }),
                  );
                  a.download = "Talon-kaynaklar.txt";
                  a.click();
                  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                }}
              >
                {ui("Kaynaklı raporu indir")}{" "}
              </button>
              {rows.map((row, i) => (
                <article key={i}>
                  <div className="sourceLink">
                    [{i + 1}] {pages[i].url}
                    <button
                      type="button"
                      disabled={
                        pending ||
                        value.offline ||
                        !value.browser ||
                        !pages[i].url.startsWith("https://")
                      }
                      onClick={() =>
                        work(async () => {
                          await invoke("open_research_source", {
                            url: pages[i].url,
                          });
                          setStatus(ui("Açma isteği tarayıcıya iletildi."));
                        })
                      }
                    >
                      {ui("Kaynağı aç")}{" "}
                    </button>
                    <button
                      type="button"
                      aria-label={i + 1 + ". kaynak adresini kopyala"}
                      onClick={() =>
                        work(async () => {
                          await copyLink(pages[i].url);
                          setStatus(ui("Kaynak adresi kopyalandı."));
                        })
                      }
                    >
                      {ui("Kopyala")}{" "}
                    </button>
                  </div>
                  <p>{row.summary}</p>
                </article>
              ))}
              {pages.length > 1 && (
                <table>
                  <thead>
                    <tr>
                      <th>{ui("Kaynak")}</th>
                      <th>{ui("Fiyat")}</th>
                      <th>{ui("Tarih")}</th>
                      <th>{ui("Koşullar")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i}>
                        <td>[{i + 1}]</td>
                        <td>{row.price || "—"}</td>
                        <td>{row.date || "—"}</td>
                        <td>{row.terms || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {answer && rows.some((r) => r.local) && (
                <details>
                  <summary>{ui("Modelin biçimlendirilmemiş yanıtı")}</summary>
                  <p>{answer}</p>
                </details>
              )}
            </div>
          )}{" "}
        </>
      )}
      <div className="wide" role="status">
        {pending ? ui("İşleniyor…") : status}
      </div>
    </div>
  );
}
