import { BrowserDevices } from "./browser-devices";
import { useState, useEffect, useRef } from "react";
import { z } from "zod";
import { report, csv } from "../../src/connectData";
import type { browserRequest } from "./browser";

const pages = z
  .array(
    z.strictObject({
      id: z.uuid(),
      title: z.string().max(120),
      origin: z.string().max(2048),
      active: z.boolean(),
    }),
  )
  .max(8);
const tabReport = report.extend({
  previousMic: z.enum(["Açık", "Sessiz", "Belirsiz"]).optional(),
  limited: z.boolean().optional(),
  excludedFrames: z.number().int().min(0).optional(),
});
type Action = z.infer<typeof browserRequest>["action"];
interface Props {
  tr: boolean;
  busy: boolean;
  offline: boolean;
  write: (value: string) => void;
}
function saveTable(table: NonNullable<z.infer<typeof report>["table"]>) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([csv([...table.meta.titles, ...table.rows])], {
      type: "text/csv;charset=utf-8",
    }),
  );
  link.download = "talon.csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
export function BrowserPanel({ tr, busy, offline, write }: Props) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [tabs, setTabs] = useState<z.infer<typeof pages>>([]),
    [code, setCode] = useState(""),
    [text, input] = useState(""),
    [message, tell] = useState(""),
    [draft, put] = useState(""),
    [working, setWorking] = useState(false),
    [info, review] = useState<z.infer<typeof tabReport>>();
  const [label, name] = useState(""),
    [value, fill] = useState(""),
    [panel, waitFor] = useState(""),
    [column, key] = useState(1),
    [frame, focus] = useState(""),
    [date, when] = useState("");
  const current = tabs.find((tab) => tab.active);
  const pending = useRef(false);
  useEffect(
    () => () => {
      if (pending.current) void window.talon.request({ type: "stop" });
    },
    [],
  );
  useEffect(() => {
    if (offline) {
      setTabs([]);
      setCode("");
    }
  }, [offline]);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(""), 90000);
    return () => clearTimeout(timer);
  }, [code]);
  const disabled = busy || working || offline;
  const refresh = async () => {
    const r = await window.talon.request({
      type: "browser",
      action: "list",
      text: "",
    });
    if (!r.ok || typeof r.value !== "string") throw Error();
    setTabs(pages.parse(JSON.parse(r.value)));
  };
  async function run(action: Action, id = current?.id) {
    if (disabled || pending.current) return;
    pending.current = true;
    setWorking(true);
    put("");
    tell("");
    review(undefined);
    try {
      if (action === "list") {
        await refresh();
        return;
      }
      const result = await window.talon.request({
        type: "browser",
        action,
        text,
        id,
        label,
        value: action === "fill" ? value : "",
        frame,
        panel,
        column,
        date: date || undefined,
      });
      if (!result.ok || typeof result.value !== "string") {
        if (!result.ok && result.error === "cancelled") {
          tell(t("İptal edildi.", "Cancelled."));
          return;
        }
        throw Error();
      }
      if (action === "connect") {
        setCode(result.value);
        return;
      }
      if (action === "disconnect") {
        setCode("");
        return;
      }
      if (action === "receive") {
        review(tabReport.parse(JSON.parse(result.value)));
        setCode("");
        return;
      }
      if (
        ["table", "pages", "scan", "focus", "meeting", "watchMeeting"].includes(
          action,
        )
      )
        review(tabReport.parse(JSON.parse(result.value)));
      else if (["read", "links"].includes(action)) put(result.value);
      else tell(result.value);
      await refresh();
    } catch {
      tell(
        t(
          "İşlem doğrulanamadı. Tekrarlamadan önce pencereyi ve hedefi kontrol et.",
          "Could not verify the action. Check the window and target before retrying.",
        ),
      );
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  function buttons(actions: Action[], turkish: string[], english: string[]) {
    return (
      <nav>
        {actions.map((action, index) => (
          <button
            type="button"
            key={action}
            disabled={
              disabled ||
              (!current &&
                !["open", "list", "connect", "receive", "disconnect"].includes(
                  action,
                ))
            }
            onClick={() => void run(action)}
          >
            {(tr ? turkish : english)[index]}
          </button>
        ))}
      </nav>
    );
  }
  return (
    <>
      <BrowserDevices tr={tr} busy={busy || working} />
      <details>
        <summary>
          {t("Chrome · Tek rapor al", "Chrome · Receive a single report")}
        </summary>
        <small>
          {t(
            "90 saniye içinde kodu Talon uzantısına gir. İncelediğin tablo, alan veya toplantı bilgilerini aktardıktan sonra Raporu al düğmesine bas.",
            "Within 90 seconds enter the code in the Talon extension. Transfer the reviewed table, form or meeting details and select Receive report.",
          )}
        </small>
        {code ? (
          <>
            <input
              aria-label={t("Tek kullanımlık kod", "Single-use code")}
              readOnly
              value={code}
              onFocus={(e) => e.currentTarget.select()}
            />
            {buttons(
              ["receive", "disconnect"],
              ["Raporu al", "Kapat"],
              ["Receive report", "Disconnect"],
            )}
          </>
        ) : (
          buttons(["connect"], ["Kod oluştur"], ["Create code"])
        )}
      </details>
      <details>
        <summary>
          {t(
            "Ayrı tarayıcı · Sayfalar ve formlar",
            "Isolated browser · Pages and forms",
          )}
        </summary>
        <small>
          {t(
            "Her sayfa ayrı oturumda açılır. Aktarılan içerik yalnızca inceleme içindir.",
            "Each page has a separate session. Imported content is for review only.",
          )}
        </small>
        <label>
          {t("HTTPS adresi veya arama", "HTTPS URL or search")}
          <input
            maxLength={2048}
            value={text}
            onChange={(e) => input(e.target.value)}
          />
        </label>
        {buttons(
          ["open", "list", "find"],
          ["Yeni pencere", "Listeyi yenile", "Sayfada bul"],
          ["New window", "Refresh list", "Find on page"],
        )}
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            aria-pressed={tab.active}
            disabled={disabled}
            onClick={() => void run("select", tab.id)}
          >
            {tab.origin} · {tab.title}
          </button>
        ))}
        {buttons(
          ["back", "forward", "reload", "close"],
          ["Geri", "İleri", "Yenile", "Pencereyi kapat"],
          ["Back", "Forward", "Reload", "Close window"],
        )}
        {buttons(
          ["top", "up", "down", "bottom", "zoomOut", "reset", "zoomIn"],
          ["Başa", "Yukarı", "Aşağı", "Sona", "Küçült", "%100", "Büyüt"],
          ["Top", "Up", "Down", "End", "Zoom out", "100%", "Zoom in"],
        )}
        {buttons(
          ["read", "links", "meeting", "watchMeeting"],
          [
            "Metni oku",
            "Bağlantılar",
            "Görüşme durumu",
            "Değişimi izle · 30 sn",
          ],
          ["Read text", "Links", "Meeting status", "Watch for a change · 30 s"],
        )}
        <label>
          {t("Aynı kökendeki çerçeve başlığı", "Same-origin frame title")}
          <input
            maxLength={100}
            value={frame}
            onChange={(e) => focus(e.target.value)}
          />
        </label>
        <label>
          {t("Beklenecek panel", "Wait for panel")}
          <input
            maxLength={80}
            value={panel}
            onChange={(e) => waitFor(e.target.value)}
          />
        </label>
        {buttons(
          ["scan", "focus"],
          ["Formu tara", "İlk hataya git"],
          ["Scan form", "Focus first error"],
        )}
        <label>
          {t(
            "Üst sayfadaki tam etiket veya tarih alanı",
            "Exact top-page label or date field",
          )}
          <input
            maxLength={120}
            value={label}
            onChange={(e) => name(e.target.value)}
          />
        </label>
        <label>
          {t("Boş alana yazılacak metin", "Text for an empty field")}
          <input
            autoComplete="off"
            maxLength={500}
            value={value}
            onChange={(e) => fill(e.target.value)}
          />
        </label>
        {buttons(
          ["fill", "press", "follow"],
          ["Yazmayı incele", "Düğmeyi incele", "Bağlantıyı incele"],
          ["Review fill", "Review button", "Review link"],
        )}
        <label>
          {t("Tarih", "Date")}
          <input
            type="date"
            value={date}
            onChange={(e) => when(e.target.value)}
          />
        </label>
        {buttons(["apply"], ["Tarihi incele"], ["Review date"])}
        <label>
          {t("Satır kimliği sütunu", "Row ID column")}
          <input
            type="number"
            min={1}
            max={50}
            value={column}
            onChange={(e) =>
              key(Math.max(1, Math.min(50, Number(e.target.value))))
            }
          />
        </label>
        {buttons(
          ["table", "pages"],
          ["İlk tablo", "En çok 10 sayfa"],
          ["First table", "Up to 10 pages"],
        )}
      </details>
      <label>
        {t(
          "Talon sekme raporunu içe aktar · JSON",
          "Import Talon tab report · JSON",
        )}
        <input
          type="file"
          disabled={working}
          accept=".json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.currentTarget.value = "";
            if (!file) return;
            setWorking(true);
            review(undefined);
            tell("");
            put("");
            try {
              if (file.size > 4000000) throw Error();
              const data = tabReport.parse(JSON.parse(await file.text()));
              if (!/^https?:$/.test(new URL(data.origin).protocol))
                throw Error();
              review(data);
            } catch {
              tell(t("Geçersiz rapor.", "Invalid report."));
            } finally {
              setWorking(false);
            }
          }}
        />
      </label>
      {working && (
        <button onClick={() => void window.talon.request({ type: "stop" })}>
          {t("Durdur", "Stop")}
        </button>
      )}
      <p role="status">{message || draft}</p>
      {draft && (
        <button disabled={busy} onClick={() => write(draft.slice(0, 6000))}>
          {t(
            "İlk 6000 karakteri taslağa al",
            "Copy first 6000 characters to draft",
          )}
        </button>
      )}
      {info && (
        <>
          <strong>{info.origin}</strong>
          {info.limited && (
            <p>{t("Tarama sınırına ulaşıldı.", "Scan limit reached.")}</p>
          )}
          {!!info.excludedFrames && (
            <p>
              {t("Dışarıda kalan çerçeve", "Excluded frames")} ·{" "}
              {info.excludedFrames}
            </p>
          )}
          {info.fields?.map((f, i) => (
            <p key={i}>
              {f.label} · {f.format} ·{" "}
              {f.required
                ? t("Zorunlu", "Required")
                : t("İsteğe bağlı", "Optional")}{" "}
              {f.error}
            </p>
          ))}
          {info.meeting && (
            <p>
              {[
                t("Görüşme mikrofonu", "Meeting microphone"),
                info.previousMic
                  ? info.previousMic + " → " + info.meeting.mic
                  : info.meeting.mic,
                info.meeting.capturedAt
                  ? new Date(info.meeting.capturedAt).toLocaleString()
                  : "",
                ...info.meeting.controls,
                ...(info.meeting.devices ?? []),
                ...(info.meeting.selected ?? []),
                ...(info.meeting.media ?? []),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {info.table && (
            <button
              onClick={() => {
                if (info.table) saveTable(info.table);
              }}
            >
              {info.table.rows.length}{" "}
              {t("satırı CSV olarak kaydet", "rows · Save CSV")}
            </button>
          )}
        </>
      )}
      {(message || draft || info) && (
        <button
          onClick={() => {
            tell("");
            review(undefined);
            put("");
          }}
        >
          {t("Sonucu temizle", "Clear result")}
        </button>
      )}
    </>
  );
}
