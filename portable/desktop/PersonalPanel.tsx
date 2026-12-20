import { useState } from "react";
import type { z } from "zod";
import { notes, type personalRequest } from "./personal";
interface Props {
  tr: boolean;
  busy: boolean;
  text: string;
  write: (text: string) => void;
}
export function PersonalPanel({ tr, busy, text, write }: Props) {
  const [items, setItems] = useState<z.infer<typeof notes>>([]),
    [id, edit] = useState<string>(),
    [value, set] = useState(""),
    [localModel, setModel] = useState(""),
    [output, show] = useState(""),
    [pending, wait] = useState(false);
  const t = (a: string, b: string) => (tr ? a : b);
  async function call(req: z.infer<typeof personalRequest>) {
    wait(true);
    try {
      const r = await window.talon.request(req);
      if (!r.ok || typeof r.value !== "string") {
        if (["load", "unload", "resident", "power"].includes(req.action)) {
          show(
            t(
              "İşlem iptal edildi veya doğrulanamadı. Ollama durumunu kontrol et.",
              "Cancelled or unverified. Check Ollama status.",
            ),
          );
          return;
        }
        show(
          !r.ok && r.error === "keyring"
            ? t(
                "Sistem anahtarlığı gerekli. Şifrelenmemiş not kaydedilmedi.",
                "Unlock your OS keyring. No plaintext fallback.",
              )
            : t("İşlem durdu. Not sınırı 64.", "Stopped. Limit 64 notes."),
        );
        return;
      }
      if (
        [
          "discover",
          "diagnose",
          "load",
          "unload",
          "resident",
          "power",
        ].includes(req.action)
      ) {
        show(r.value);
        return;
      }
      setItems(notes.parse(JSON.parse(r.value)));
      edit(undefined);
      set("");
      show("");
    } catch {
      show(t("Notlar açılamadı.", "Cannot load notes."));
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset disabled={busy || pending}>
      <nav>
        <button onClick={() => call({ type: "personal", action: "diagnose" })}>
          {t("Yerel tanı", "Local checks")}
        </button>
        <button onClick={() => call({ type: "personal", action: "discover" })}>
          Ollama · LM Studio
        </button>
        <button onClick={() => call({ type: "personal", action: "list" })}>
          {t("Notları göster", "Show notes")}
        </button>
      </nav>
      <label>
        Ollama · {t("Yerel model adı", "Local model name")}
        <input
          value={localModel}
          maxLength={160}
          onChange={(e) => setModel(e.target.value)}
        />
      </label>
      <nav>
        <button onClick={() => call({ type: "personal", action: "power" })}>
          {t("Pil ve sıcaklık", "Power and thermals")}
        </button>
        <button onClick={() => call({ type: "personal", action: "resident" })}>
          {t("Bellektekiler", "In memory")}
        </button>
        <button
          disabled={!localModel.trim()}
          onClick={() =>
            call({ type: "personal", action: "load", model: localModel.trim() })
          }
        >
          {t("10 dk hazır tut", "Keep warm 10 min")}
        </button>
        <button
          disabled={!localModel.trim()}
          onClick={() =>
            call({
              type: "personal",
              action: "unload",
              model: localModel.trim(),
            })
          }
        >
          {t("Bellekten çıkar", "Unload")}
        </button>
      </nav>
      <pre role="status">{output}</pre>
      <small>
        {t(
          "Şifreli yerel notlar. Yalnızca taslağa eklediklerin gönderim onayında görünür.",
          "Encrypted local notes. Add a note to a draft to include it in the submission preview.",
        )}
      </small>
      <label>
        {t("Kişisel tercih", "Personal preference")}
        <textarea
          maxLength={500}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <nav>
        <button
          disabled={!value.trim()}
          onClick={() => call({ type: "personal", action: "save", id, value })}
        >
          {id ? t("Güncelle", "Update") : t("Kaydet", "Save")}
        </button>
        {id && (
          <button
            onClick={() => {
              edit(undefined);
              set("");
            }}
          >
            {t("Vazgeç", "Cancel")}
          </button>
        )}
      </nav>
      {items.map((row) => (
        <div key={row.id}>
          <small>{new Date(row.at).toLocaleString()}</small>
          <pre>{row.value}</pre>
          <nav>
            <button
              onClick={() =>
                write([text, row.value].filter(Boolean).join("\n"))
              }
            >
              {t("Taslağa ekle", "Add to draft")}
            </button>
            <button
              onClick={() => {
                edit(row.id);
                set(row.value);
              }}
            >
              {t("Düzenle", "Edit")}
            </button>
            <button
              onClick={() =>
                call({ type: "personal", action: "delete", id: row.id })
              }
            >
              {t("Sil", "Delete")}
            </button>
          </nav>
        </div>
      ))}
    </fieldset>
  );
}
