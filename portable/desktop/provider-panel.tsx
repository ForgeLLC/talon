import { useState, useEffect } from "react";
import { stats, type ProviderRequest } from "./provider";
import type { Studio } from "./studio";
import { z } from "zod";
interface Props {
  value: Studio;
  initial: Studio;
  tr: boolean;
  update: (patch: Partial<Studio>) => void;
}
export function ProviderPanel({ value, initial, tr, update }: Props) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [label, select] = useState(initial.profiles[0]?.label || "");
  const [status, set] = useState<z.infer<typeof stats>>(),
    [key, secret] = useState(""),
    [notice, tell] = useState(""),
    [busy, work] = useState(false);
  const item = initial.profiles.find((p) => p.label === label);
  const draft = value.profiles.find((p) => p.label === label);
  const price = draft?.price ?? { perCall: 0, limit: 0 };
  const errors: Record<string, string> = {
    budget: t("Aylık tahmini sınır doldu.", "Estimated monthly limit reached."),
    auth: t(
      "Erişim reddedildi. Anahtarı kontrol et.",
      "Access denied. Check the key.",
    ),
    vault: t(
      "Güvenli sistem kasası kullanılamıyor.",
      "Secure storage unavailable.",
    ),
    key: t("Önce anahtarı kaydet.", "Store a key first."),
    quota: t("Kota veya hız sınırı.", "Quota or rate limit."),
    endpoint: t("Model veya adres bulunamadı.", "Model or endpoint not found."),
    offline: t("Çevrimdışı kilit açık.", "Offline lock enabled."),
    dns: t("Alan adı çözümlenemedi.", "DNS lookup failed."),
    tls: t("TLS sertifikası doğrulanamadı.", "TLS verification failed."),
    format: t(
      "Model yanıtı boş veya uyumsuz.",
      "Empty or incompatible model response.",
    ),
    timeout: t("Zaman aşımı.", "Request timed out."),
    cancelled: t("İptal edildi.", "Cancelled."),
  };
  async function manage(action: "store" | "remove" | "inspect" | "probe") {
    if (!item) return;
    work(true);
    tell("");
    const target = item.target;
    try {
      const req: ProviderRequest =
        action === "store"
          ? { type: "provider", action, target, key }
          : { type: "provider", action, target };
      const r = await window.talon.request(req);
      if (!r.ok) {
        tell(
          errors[r.error] ||
            t(
              "İstek başarısız. Bağlantıyı ve profili kontrol et.",
              "Request failed. Check the connection and profile.",
            ),
        );
        return;
      }
      if (action === "inspect") {
        set(stats.parse(JSON.parse(String(r.value))));
        return;
      }
      if (action !== "probe") secret("");
      tell(
        action === "probe"
          ? t("Yanıt alındı · ", "Response received · ") + r.value
          : t("Kasa güncellendi.", "Vault updated."),
      );
    } catch {
      tell(t("İşlem başarısız.", "Request failed."));
    } finally {
      if (action !== "inspect") {
        try {
          const info = await window.talon.request({
            type: "provider",
            action: "inspect",
            target,
          });
          if (info.ok) set(stats.parse(JSON.parse(String(info.value))));
        } catch {
          set(undefined);
        }
      }
      work(false);
    }
  }
  useEffect(() => {
    set(undefined);
    secret("");
    void manage("inspect");
  }, [label]);
  return (
    <>
      <h2>{t("Görev yönlendirme", "Model routing")}</h2>
      <div className="studioPair">
        {(
          [
            "chat",
            "plan",
            "vision",
            "tts",
            "fallback",
            "ttsBackup",
            "summarize",
            "translate",
            "proofread",
            "visionBackup",
          ] as const
        ).map((kind, i) => (
          <label key={kind}>
            {
              (tr
                ? [
                    "Sohbet",
                    "Planlama",
                    "Görüntü",
                    "Seslendirme",
                    "Yedek sohbet",
                    "Yedek seslendirme",
                    "Özet",
                    "Çeviri",
                    "Yazım düzeltme",
                    "Yedek görüntü",
                  ]
                : [
                    "Chat",
                    "Planning",
                    "Vision",
                    "Read aloud",
                    "Fallback chat",
                    "Fallback speech",
                    "Summary",
                    "Translation",
                    "Proofreading",
                    "Fallback vision",
                  ])[i]
            }
            <select
              value={value.routes[kind]}
              onChange={(e) =>
                update({
                  routes: { ...value.routes, [kind]: e.target.value },
                })
              }
            >
              <option value="">
                {!["chat", "plan", "vision", "tts"].includes(kind)
                  ? t("Kapalı", "Disabled")
                  : kind === "tts"
                    ? t("Yerel ses", "System voice")
                    : t("Etkin model", "Current model")}
              </option>
              {value.profiles
                .filter(
                  (p) =>
                    !["tts", "ttsBackup"].includes(kind) ||
                    ["compatible", "openai"].includes(p.target.protocol),
                )
                .map((p) => (
                  <option key={p.label}>{p.label}</option>
                ))}
            </select>
          </label>
        ))}
      </div>
      {value.routes.tts && (
        <>
          <small>
            {t(
              "OpenAI uyumlu MP3 servisi. API kökü veya tam /audio/speech adresi.",
              "OpenAI-compatible MP3 service. Use the API base or full /audio/speech endpoint.",
            )}
          </small>
          <label>
            {t("Ses kimliği", "Voice ID")}
            <input
              maxLength={100}
              value={value.speaker}
              onChange={(e) => update({ speaker: e.target.value })}
            />
          </label>
        </>
      )}
      <h2>{t("Kasa ve bağlantı", "Vault and connection")}</h2>
      <small>
        {t(
          "Önce profili kaydet ve Ayarlar’ı yeniden aç. Anahtar değişiklikleri ayrı onayla hemen uygulanır. Profili silmeden önce anahtarını kaldır.",
          "Save profiles and reopen Settings first. Confirmed key changes take effect immediately. Remove the key before deleting its profile.",
        )}
      </small>
      {item && (
        <>
          <select
            aria-label={t("Kayıtlı profil", "Saved profile")}
            value={label}
            disabled={busy}
            onChange={(e) => select(e.target.value)}
          >
            {initial.profiles.map((p) => (
              <option key={p.label}>{p.label}</option>
            ))}
          </select>
          <small>
            {item.target.model} · {item.target.url}
          </small>
          {status && (
            <small>
              {status.saved
                ? t("Anahtar kayıtlı", "Key stored")
                : t("Kayıtlı anahtar yok", "No saved key")}{" "}
              ·{" "}
              {status.vault
                ? t("Kasa açık", "Vault available")
                : t("Kasa kullanılamıyor", "Vault unavailable")}
            </small>
          )}
          <input
            type="password"
            autoComplete="off"
            maxLength={1200}
            aria-label="API key"
            placeholder="API key"
            disabled={!status?.vault || busy}
            value={key}
            onChange={(e) => secret(e.target.value)}
          />
          <nav>
            <button
              disabled={!key || busy || !status?.vault}
              onClick={() => manage("store")}
            >
              {t("Anahtarı kaydet", "Store key")}
            </button>
            <button
              disabled={busy || !status?.saved}
              onClick={() => manage("remove")}
            >
              {t("Anahtarı sil", "Delete key")}
            </button>
            <button disabled={busy} onClick={() => manage("probe")}>
              {t("Metin testi", "Test text")}
            </button>
          </nav>
          <small role="status">
            {busy ? t("İşleniyor…", "Working…") : notice}
          </small>
          {draft && (
            <>
              <h2>{t("Tahmini bütçe · USD", "Estimated budget · USD")}</h2>
              <small>
                {t(
                  "Aylık UTC · Deneme başına sabit tahmin. Hatalı istekler de sayılır. Bildirilen tokenların tahmini de sınıra ulaşırsa yeni istekler durur. Gerçek fatura farklı olabilir. Sıfır sınır yok demektir.",
                  "Monthly UTC · Fixed estimate per attempt, including failures. The reported-token estimate also stops new requests at the limit. Actual charges may differ. Zero disables the limit.",
                )}
              </small>
              {status && (
                <strong>
                  {status.attempts} {t("deneme", "attempts")} · ${status.spent}{" "}
                  {status.inputTokens !== undefined && (
                    <>
                      {t("Giriş / çıkış tokenları", "Input / output tokens")}{" "}
                      {status.inputTokens} / {status.outputTokens} ·{" "}
                    </>
                  )}
                  {status.remaining !== undefined && (
                    <>
                      {t(
                        "Servisin bildirdiği kalan istek",
                        "Reported remaining requests",
                      )}{" "}
                      {status.remaining}{" "}
                      {status.reset && " · Reset " + status.reset} ·{" "}
                    </>
                  )}
                  {status.tokenCost !== undefined && (
                    <>
                      {" "}
                      · {t("Token tahmini", "Token estimate")} $
                      {status.tokenCost.toFixed(6)}{" "}
                    </>
                  )}{" "}
                  · {status.last}{" "}
                  {status.time ? new Date(status.time).toLocaleString() : ""}
                </strong>
              )}
              <div className="studioPair">
                {(["perCall", "limit", "inputRate", "outputRate"] as const).map(
                  (k) => (
                    <label key={k}>
                      {k === "perCall"
                        ? t("İstek başına", "Per request")
                        : k === "limit"
                          ? t("Aylık sınır", "Monthly limit")
                          : k === "inputRate"
                            ? t(
                                "Milyon giriş tokenı",
                                "Per million input tokens",
                              )
                            : t(
                                "Milyon çıkış tokenı",
                                "Per million output tokens",
                              )}
                      <input
                        type="number"
                        min="0"
                        step="0.000001"
                        value={price[k] ?? 0}
                        onChange={(e) => {
                          const n = e.target.valueAsNumber;
                          update({
                            profiles: value.profiles.map((p) =>
                              p.label !== label
                                ? p
                                : {
                                    ...p,
                                    price: {
                                      ...price,
                                      [k]: Number.isFinite(n) ? n : 0,
                                    },
                                  },
                            ),
                          });
                        }}
                      />
                    </label>
                  ),
                )}
              </div>
              {price.limit > 0 && !price.perCall && (
                <small>
                  {t(
                    "Sınır için istek tutarını gir.",
                    "Set a per-request estimate to enable a limit.",
                  )}
                </small>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
