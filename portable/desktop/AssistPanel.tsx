import { useState } from "react";
import { z } from "zod";
import { history, events, type Assist } from "./assist";
const pack = z.object({ installed: z.number(), partial: z.number() });
const voices = z.object({ active: z.string(), base: pack, turbo: pack });
interface Props {
  tr: boolean;
  busy: boolean;
  install: (pack: "base" | "turbo") => Promise<void>;
}
export function AssistPanel({ tr, busy, install }: Props) {
  const [items, list] = useState<z.infer<typeof history>>([]),
    [journal, setJournal] = useState<z.infer<typeof events>>([]),
    [message, show] = useState(""),
    [packs, set] = useState<z.infer<typeof voices>>(),
    [pending, wait] = useState(false);
  const t = (a: string, b: string) => (tr ? a : b);
  async function invoke(req: Assist) {
    wait(true);
    try {
      const r = await window.talon.request(req);
      if (!r.ok || typeof r.value !== "string") {
        show(
          !r.ok && r.error === "vault"
            ? t(
                "Şifreli sistem kasası gerekli.",
                "An encrypted OS keyring is required.",
              )
            : t(
                "İşlem iptal edildi veya doğrulanamadı. Dosya adını ve izinleri kontrol et.",
                "Cancelled or not verified. Check the file name and permissions.",
              ),
        );
        return;
      }
      show("");
      if (req.type === "mode" || req.type === "copyMark") show(r.value);
      else if (req.action === "status") set(voices.parse(JSON.parse(r.value)));
      else if (req.action === "replay") show("Talon");
      else if (["audit", "verify", "clearHistory"].includes(req.action))
        setJournal(events.parse(JSON.parse(r.value)));
      else {
        list(history.parse(JSON.parse(r.value)));
        if (req.action === "copyNear")
          show(t("Kopya oluşturuldu.", "Copy created."));
      }
    } catch {
      show(t("Sonuç okunamadı.", "Cannot read result."));
    } finally {
      wait(false);
    }
  }
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return (
    <fieldset disabled={busy || pending}>
      <legend>{t("Çalışma kipi", "Operation mode")}</legend>
      <nav>
        {(["normal", "preview", "guide", "drive", "background"] as const).map(
          (value, i) => (
            <button key={value} onClick={() => invoke({ type: "mode", value })}>
              {
                (tr
                  ? [
                      "Normal",
                      "Önizle",
                      "Rehber",
                      "Adımları onayla",
                      "Arka plan",
                    ]
                  : [
                      "Normal",
                      "Preview",
                      "Guide",
                      "Approve steps",
                      "Background",
                    ])[i]
              }
            </button>
          ),
        )}
        <button onClick={() => invoke({ type: "assist", action: "replay" })}>
          {t("Açılışı oynat", "Replay intro")}
        </button>
      </nav>
      <p role="status">{message}</p>
      <h3>Whisper</h3>
      <p>
        {t(
          "Durdur indirmeyi duraklatır. Devam için aynı modeli seç. Yerel CPU kullanılır.",
          "Stop pauses a download. Select the model again to resume. Uses local CPU.",
        )}
      </p>
      <nav>
        <button onClick={() => invoke({ type: "assist", action: "status" })}>
          {t("Durumu yenile", "Check status")}
        </button>
        {(["base", "turbo"] as const).map((p) => (
          <button
            key={p}
            onClick={async () => {
              await install(p);
              await invoke({ type: "assist", action: "status" });
            }}
          >
            {p === "base" ? "Base" : "Large v3 Turbo Q5"}
            {packs &&
              " · " +
                Math.round((packs[p].installed || packs[p].partial) / 1e6) +
                " MB"}
            {packs?.active === p && packs[p].installed > 0
              ? t(" · etkin", " · active")
              : ""}
          </button>
        ))}
      </nav>
      <h3>{t("Belge konumları", "Document locations")}</h3>
      <p>
        {t(
          "En çok 16 MiB. Seçtiğin dosyanın yanına yeni kopya oluşturulur. Mevcut dosya korunur.",
          "Up to 16 MiB. Create a new copy beside the chosen file. Existing files are preserved.",
        )}
      </p>
      <nav>
        {(["remember", "references", "reset"] as const).map((action, i) => (
          <button
            key={action}
            onClick={() => invoke({ type: "assist", action })}
          >
            {
              (tr
                ? ["Konum kaydet", "Konumları göster", "Konumları unut"]
                : ["Remember location", "List locations", "Forget locations"])[
                i
              ]
            }
          </button>
        ))}
      </nav>
      {items.map((r) => (
        <p key={r.id}>
          {new Date(r.at).toDateString() === yesterday.toDateString()
            ? t("Dün", "Yesterday")
            : new Date(r.at).toLocaleDateString()}{" "}
          · {r.path}{" "}
          <button
            onClick={() =>
              invoke({ type: "assist", action: "copyNear", id: r.id })
            }
          >
            {t("Yanına kopyala", "Copy beside")}
          </button>
        </p>
      ))}
      <h3>{t("İşlem günlüğü", "Action journal")}</h3>
      <nav>
        <button onClick={() => invoke({ type: "assist", action: "audit" })}>
          {t("İşlemleri göster", "Show actions")}
        </button>
        <button
          onClick={() => invoke({ type: "assist", action: "clearHistory" })}
        >
          {t("Sonuçlananları temizle", "Clear resolved")}
        </button>
      </nav>
      {journal.map((r) => (
        <p key={r.id}>
          {new Date(r.at).toLocaleString()} · {r.action} · {r.status}{" "}
          {["pending", "uncertain"].includes(r.status) && (
            <button
              onClick={() =>
                invoke({ type: "assist", action: "verify", id: r.id })
              }
            >
              {t("Kontrol ettim", "Reviewed")}
            </button>
          )}
        </p>
      ))}
    </fieldset>
  );
}
