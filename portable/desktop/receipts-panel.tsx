import { useEffect, useState } from "react";
import { receiptResult, type Receipt } from "./receipts";
export function ReceiptsPanel({
  tr,
  history,
}: {
  tr: boolean;
  history: boolean;
}) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [items, setItems] = useState<Receipt[]>([]),
    [busy, setBusy] = useState(false),
    [error, notify] = useState(""),
    [filter, setFilter] = useState("");
  const labels: Record<Receipt["kind"], string> = {
    navigation: t("Tarayıcıya iletilen adres", "Browser handoff"),
    residency: t("Yerel model yönetimi", "Local model management"),
    oauth: t("Google yetkilendirmesi", "Google authorization"),
    chat: t("Sohbet · Metin", "Chat · Text"),
    plan: t("Plan · Metin", "Plan · Text"),
    vision: t("Görüntü ve metin", "Image and text"),
    speechService: t("Ses kaydı", "Voice recording"),
    speak: t("Seslendirme · Metin", "Read aloud · Text"),
    probe: t("Model testi · Metin", "Model test · Text"),
    install: t("Whisper indirme isteği", "Whisper download request"),
  };
  async function get(action: "list" | "clear") {
    setBusy(true);
    notify("");
    try {
      const r = await window.talon.request({ type: "receipts", action });
      if (!r.ok || typeof r.value !== "string") throw Error();
      const value = receiptResult.parse(JSON.parse(r.value));
      setItems(value.items);
      if (value.missed)
        notify(
          t(
            "Bu oturumda bazı istekler kaydedilemedi.",
            "Some requests could not be recorded this session.",
          ),
        );
    } catch {
      notify(
        t(
          "Kayıtlar okunamadı. Yeniden dene.",
          "Could not read receipts. Retry.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void get("list");
  }, []);
  return (
    <>
      <h2>{t("Veri akışı makbuzları", "Transfer receipts")}</h2>
      <small>
        {t(
          "Bu alandaki son 100 bağlantı ve tarayıcıya iletilen adres. Yalnız ilk hedef, veri türü, saat ve sonuç saklanır. Yanıt kodu işlemin tamamlandığını kanıtlamaz.",
          "Last 100 recorded requests and browser handoffs in this workspace. Only the initial host, category, time and status are kept. HTTP status does not prove task completion.",
        )}
      </small>
      {!history && (
        <strong>
          {t(
            "Kayıt Gizlilik bölümünden kapatıldı.",
            "Recording is off in Privacy.",
          )}
        </strong>
      )}
      <nav>
        <button disabled={busy} onClick={() => void get("list")}>
          {t("Yenile", "Refresh")}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                t(
                  "Bu çalışma alanındaki tüm makbuzlar silinsin mi?",
                  "Clear all receipts in this workspace?",
                ),
              )
            )
              void get("clear");
          }}
        >
          {t("Makbuzları temizle", "Clear receipts")}
        </button>
      </nav>
      <small role="status">
        {busy
          ? t("İşleniyor…", "Working…")
          : error ||
            (!items.length ? t("Henüz kayıt yok.", "No receipts yet.") : "")}
      </small>
      {!!items.length && (
        <label>
          {t("Alan adı veya veri türü", "Host or category")}
          <input
            maxLength={253}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      )}
      {items
        .filter((r) =>
          (r.host + " " + labels[r.kind])
            .toLowerCase()
            .includes(filter.toLowerCase()),
        )
        .map((r, i) => (
          <div key={i}>
            <strong>{labels[r.kind]}</strong> · <bdi dir="ltr">{r.host}</bdi>
            <br />
            <small>
              {new Date(r.at).toLocaleString(tr ? "tr-TR" : "en-US")} ·{" "}
              {r.status === "handoff"
                ? t("Tarayıcıya iletildi", "Handed to browser")
                : r.status === "cancelled"
                  ? t("İptal", "Cancelled")
                  : r.status === "network"
                    ? t("Bağlantı hatası", "Network failure")
                    : "HTTP " + r.status}
            </small>
          </div>
        ))}
    </>
  );
}
