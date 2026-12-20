import { useState } from "react";
import { z } from "zod";
import type { Profile } from "../../src/profile";
import { draftInfo, type ProviderRequest } from "./provider";
interface Props {
  tr: boolean;
  busy: boolean;
  offline: boolean;
  text: string;
  target: Profile;
  apiKey: string;
  write: (s: string) => void;
  show: (s: string) => void;
  fallback?: Profile;
  onFallback: () => void;
}
export function DraftPanel({
  tr,
  busy,
  offline,
  text,
  target,
  apiKey,
  write,
  show,
  fallback,
  onFallback,
}: Props) {
  const [items, setItems] = useState<z.infer<typeof draftInfo>[]>([]),
    [loaded, setLoaded] = useState(false),
    [message, tell] = useState(""),
    [working, work] = useState(false),
    [review, setReview] = useState<{ id: string; text: string }>();
  const disabled = busy || working;
  const t = (a: string, b: string) => (tr ? a : b);
  const errors: Record<string, string> = {
    credential: t(
      "Kayıtlı anahtar farklı. Taslağı açıp kopyasını düzenle.",
      "The saved key differs. Review and edit a copy.",
    ),
    profile: t(
      "Önce modeli Ayarlar’da profil olarak kaydet.",
      "First save a named profile in Settings.",
    ),
    invalid: t(
      "Geçerli bir model ve mesaj seç.",
      "Choose a valid model and message.",
    ),
    vault: t(
      "Şifreli sistem kasası kullanılamıyor.",
      "Encrypted vault unavailable.",
    ),
    uncertain: t(
      "Sonuç belirsiz. Yeniden gönderim engellendi.",
      "Outcome uncertain. Replay blocked.",
    ),
    stale: t(
      "İstek artık güncel değil. Listeyi yenile.",
      "Request expired. Refresh the list.",
    ),
    offline: t("Çevrimdışı kilit açık.", "Offline lock enabled."),
    full: t("25 taslak sınırına ulaşıldı.", "Maximum 25 drafts reached."),
    cancelled: t("İptal edildi.", "Cancelled."),
    budget: t("Bütçe sınırına ulaşıldı.", "Budget limit reached."),
  };
  async function request(req: ProviderRequest) {
    work(true);
    tell("");
    try {
      const r = await window.talon.request(req);
      if (!r.ok) {
        if (req.action === "sendDraft") {
          setReview(undefined);
          setItems([]);
          setLoaded(false);
        }
        tell(
          errors[r.error] ||
            t(
              "İstek başarısız. Yenile ve sonucu kontrol et.",
              "Request failed. Refresh to check the result.",
            ),
        );
        return;
      }
      if (typeof r.value !== "string") throw Error();
      if (req.action === "openDraft") {
        setReview({ id: req.id, text: r.value });
        return;
      }
      if (
        [
          "summarize",
          "translate",
          "proofread",
          "sendDraft",
          "fallback",
        ].includes(req.action)
      ) {
        show(r.value);
        if (req.action === "sendDraft") {
          setItems((old) => old.filter((x) => x.id !== req.id));
          setReview(undefined);
        }
        tell(t("Yanıt aşağıda.", "Response below."));
        return;
      }
      setReview(undefined);
      setItems(z.array(draftInfo).parse(JSON.parse(r.value)));
      setLoaded(true);
      if (req.action === "enqueue")
        tell(t("Şifreli taslak eklendi.", "Encrypted draft added."));
    } catch {
      tell(t("Taslak işlemi başarısız.", "Draft operation failed."));
    } finally {
      if (req.action === "fallback") onFallback();
      work(false);
    }
  }
  return (
    <>
      <details>
        <summary>{t("Metin araçları", "Text tools")}</summary>
        <small>
          {t(
            "Ayarlar bölümünde her araç için bir profil ata. Yalnızca yazılan metin kullanılır.",
            "Assign a profile to each tool in Settings. Only the typed text is used.",
          )}
        </small>
        <nav>
          {(["summarize", "translate", "proofread"] as const).map(
            (action, i) => (
              <button
                key={action}
                disabled={disabled || !text.trim() || text.length > 5600}
                onClick={() => request({ type: "provider", action, text })}
              >
                {
                  (tr
                    ? ["Özetle", "Türkçeye çevir", "Yazımı düzelt"]
                    : ["Summarize", "Translate to English", "Proofread"])[i]
                }
              </button>
            ),
          )}
        </nav>
      </details>
      {fallback && (
        <nav>
          <button
            disabled={disabled || offline}
            onClick={() =>
              void request({ type: "provider", action: "fallback", text })
            }
          >
            {t("Yedek modele sor", "Ask fallback model")} · {fallback.model}
          </button>
          <small>
            {fallback.url} ·{" "}
            {t(
              "İlk istek ücretlendirilmiş olabilir.",
              "The first request may have incurred a charge.",
            )}
          </small>
        </nav>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && !disabled)
            void request({ type: "provider", action: "drafts" });
          if (!e.currentTarget.open) setReview(undefined);
        }}
      >
        <summary>
          {t("Şifreli taslaklar", "Encrypted drafts")}
          {loaded && ` · ${items.length}`}
        </summary>
        <small>
          {t(
            "Yalnızca kayıtlı profiller. Kendiliğinden gönderim yok. Anahtar değişirse kopyasını incele.",
            "Saved profiles only. No automatic delivery. Review a copy if the key changes.",
          )}
        </small>
        <nav>
          <button
            disabled={disabled || !text.trim()}
            onClick={() =>
              request({
                type: "provider",
                action: "enqueue",
                text,
                target,
                key: apiKey,
              })
            }
          >
            {t("Taslağı kaydet", "Save draft")}
          </button>
          <button
            disabled={disabled}
            onClick={() => request({ type: "provider", action: "drafts" })}
          >
            {t("Taslakları yenile", "Refresh drafts")}
          </button>
        </nav>
        {items.map((item) => (
          <div key={item.id}>
            <small>
              {new Date(item.at).toLocaleString()} · {item.target.model} ·{" "}
              {item.target.url}
            </small>
            {item.pending && <strong>{errors.uncertain}</strong>}
            <nav>
              <button
                disabled={disabled}
                onClick={() =>
                  request({
                    type: "provider",
                    action: "openDraft",
                    id: item.id,
                  })
                }
              >
                {t("İncele", "Review")}
              </button>
              <button
                disabled={disabled}
                onClick={() => {
                  if (window.confirm(t("Taslak silinsin mi?", "Delete draft?")))
                    void request({
                      type: "provider",
                      action: "deleteDraft",
                      id: item.id,
                    });
                }}
              >
                {t("Sil", "Delete")}
              </button>
            </nav>
            {review?.id === item.id && (
              <>
                <article>{review.text}</article>
                <nav>
                  <button
                    disabled={disabled || item.pending || offline}
                    onClick={() =>
                      request({
                        type: "provider",
                        action: "sendDraft",
                        id: item.id,
                      })
                    }
                  >
                    {t("Onayla ve gönder", "Confirm and send")}
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => {
                      if (
                        !text ||
                        text === review.text ||
                        window.confirm(
                          t(
                            "Mevcut metin değiştirilsin mi?",
                            "Replace current text?",
                          ),
                        )
                      )
                        write(review.text);
                    }}
                  >
                    {t("Kopyayı düzenle", "Edit copy")}
                  </button>
                </nav>
              </>
            )}
          </div>
        ))}
      </details>
      {(working || message) && (
        <small role="status">
          {working ? t("İşleniyor…", "Working…") : message}
        </small>
      )}
    </>
  );
}
