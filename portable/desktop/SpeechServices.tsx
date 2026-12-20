import { useEffect, useRef, useState } from "react";
import { catalog } from "../../src/speech";
import { record } from "../../src/audio";

interface Props {
  tr: boolean;
  busy: boolean;
  offline: boolean;
  write: (text: string) => void;
}
export function SpeechServices({ tr, busy, offline, write }: Props) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [client, setClient] = useState(""),
    [password, setPassword] = useState(""),
    [useSaved, useVault] = useState(false);
  const [index, pick] = useState(3),
    [url, endpoint] = useState<string>(catalog[3][3]),
    [key, secret] = useState(""),
    [custom, setCustom] = useState(""),
    [language, lang] = useState(tr ? "tr" : "en");
  const [name, model, kind, fixed] = catalog[index];
  const [wav, setWave] = useState(""),
    [preview, review] = useState(""),
    [message, tell] = useState(""),
    [text, result] = useState(""),
    [sending, submit] = useState(false),
    [listening, setListening] = useState(false);
  const pending = useRef(0),
    stop = useRef<() => void>(() => {}),
    inFlight = useRef(false);
  useEffect(() => {
    const cancel = () => {
      pending.current++;
      stop.current();
      setListening(false);
      if (inFlight.current) void window.talon.request({ type: "stop" });
      inFlight.current = false;
      submit(false);
      tell("");
    };
    window.addEventListener("talon-stop", cancel);
    return () => window.removeEventListener("talon-stop", cancel);
  }, []);
  useEffect(
    () => () => {
      pending.current++;
      stop.current();
      if (inFlight.current) void window.talon.request({ type: "stop" });
    },
    [],
  );
  useEffect(() => {
    if (!wav) {
      review("");
      return;
    }
    const uri = URL.createObjectURL(
      new Blob([Uint8Array.from(atob(wav), (s) => s.charCodeAt(0))], {
        type: "audio/wav",
      }),
    );
    review(uri);
    return () => URL.revokeObjectURL(uri);
  }, [wav]);
  async function capture() {
    if (listening) {
      stop.current();
      return;
    }
    const id = ++pending.current;
    setWave("");
    result("");
    tell("");
    setListening(true);
    const fail = () => {
      if (id === pending.current) {
        setListening(false);
        tell(
          t("Mikrofonu ve izinleri kontrol et.", "Check microphone access."),
        );
      }
    };
    stop.current = () => {
      pending.current++;
      setListening(false);
    };
    try {
      const close = await record((value) => {
        if (id === pending.current) {
          setWave(value);
          setListening(false);
        }
      }, fail);
      if (id !== pending.current) close();
      else stop.current = close;
    } catch {
      fail();
    }
  }
  async function authorize(action: "googleConnect" | "googleForget") {
    const id = ++pending.current;
    inFlight.current = true;
    submit(true);
    tell(t("Onay bekleniyor…", "Awaiting approval…"));
    try {
      const r = await window.talon.request({
        type: "speechService",
        action,
        target: { url, name, model, protocol: "stt-" + kind + "-" + language },
        client,
        secret: password,
      });
      if (id !== pending.current) return;
      if (!r.ok) throw Error();
      useVault(action === "googleConnect");
      secret("");
      tell(
        action === "googleConnect"
          ? t("Google bağlantısı kaydedildi.", "Google authorization saved.")
          : t("Yerel yetki silindi.", "Local credentials removed."),
      );
    } catch {
      if (id === pending.current)
        tell(
          t(
            "İstemci bilgilerini, adresi, yetkiyi ve kasayı kontrol et.",
            "Check client credentials, endpoint, consent and vault.",
          ),
        );
    } finally {
      inFlight.current = false;
      if (id === pending.current) {
        submit(false);
        setPassword("");
      }
    }
  }
  async function manageRoute(
    role: "primary" | "backup",
    action: "saveRoute" | "inspectRoute" | "removeRoute",
  ) {
    const id = ++pending.current;
    submit(true);
    tell("");
    try {
      const r = await window.talon.request({
        type: "speechService",
        role,
        action,
        ...(action === "saveRoute"
          ? {
              config: {
                target: {
                  name,
                  url,
                  model: model || custom,
                  protocol: "stt-" + kind + "-" + language,
                },
                key,
                useSaved: kind === "chirp" && useSaved,
              },
            }
          : {}),
      });
      if (id !== pending.current) return;
      if (!r.ok) throw Error();
      tell(
        (role === "primary" ? t("Ana", "Primary") : t("Yedek", "Fallback")) +
          " · " +
          (r.value || t("Silindi", "Removed")),
      );
    } catch {
      if (id === pending.current)
        tell(
          t(
            "Adres, anahtar ve sistem kasasını kontrol et.",
            "Check the URL, credentials and system vault.",
          ),
        );
    } finally {
      if (id === pending.current) submit(false);
    }
  }
  async function send(routed = false) {
    const id = ++pending.current;
    inFlight.current = true;
    submit(true);
    result("");
    tell(
      t("Onay bekleniyor veya işleniyor…", "Awaiting approval or processing…"),
    );
    try {
      const r = await window.talon.request(
        routed
          ? { type: "speechService", action: "routed", wav }
          : {
              type: "speechService",
              wav,
              useSaved: kind === "chirp" && useSaved,
              key,
              target: {
                url,
                name,
                model: model || custom,
                protocol: "stt-" + kind + "-" + language,
              },
            },
      );
      if (pending.current !== id) return;
      if (r.ok && typeof r.value === "string") {
        result(r.value);
        tell("");
        return;
      }
      const code = r.ok ? "" : r.error;
      tell(
        code === "cancelled"
          ? t("İptal edildi.", "Cancelled.")
          : code === "offline"
            ? t("Çevrimdışı kilit açık.", "Offline lock is on.")
            : code === "wav"
              ? t(
                  "16 kHz mono PCM16 WAV gerekli.",
                  "A mono 16 kHz PCM16 WAV is required.",
                )
              : t(
                  "Adres, model, anahtar ve ses kaydını kontrol et.",
                  "Check endpoint, model, key and recording.",
                ),
      );
    } catch {
      if (id === pending.current)
        tell(t("Bağlantı kesildi.", "Connection lost."));
    } finally {
      inFlight.current = false;
      if (id === pending.current) submit(false);
    }
  }
  const disabled = busy || sending || listening;
  return (
    <div>
      <strong>
        {t(
          "Ses servisleri · Onaylı kayıt",
          "Speech providers · Reviewed recording",
        )}
      </strong>
      <small>
        {t(
          "En fazla 45 saniye. Kaydı dinle ve göndermeden önce adresi doğrula. Otomatik aktarım kapalı.",
          "Up to 45 seconds. Listen and verify the endpoint before sending. No automatic upload.",
        )}
      </small>
      <details>
        <summary>
          {t("Kayıtlı döküm rotaları", "Saved transcription routes")}
        </summary>
        <small>
          {t(
            "Aşağıdaki ayarları ve anahtarı şifreli kaydet. Yedek yalnızca kayıtlı rotayla gönderimde, hata ve yeni onay sonrasında kullanılır.",
            "Save the settings and credential below encrypted. Fallback is available on routed requests only after failure and fresh consent.",
          )}
        </small>
        {(["primary", "backup"] as const).map((role) => (
          <fieldset key={role} disabled={disabled}>
            <legend>
              {role === "primary"
                ? t("Ana döküm", "Primary transcription")
                : t("Yedek döküm", "Fallback transcription")}
            </legend>
            <nav>
              <button onClick={() => manageRoute(role, "saveRoute")}>
                {t("Seçili ayarları kaydet", "Save selected settings")}
              </button>
              <button onClick={() => manageRoute(role, "inspectRoute")}>
                {t("Göster", "Inspect")}
              </button>
              <button onClick={() => manageRoute(role, "removeRoute")}>
                {t("Sil", "Remove")}
              </button>
            </nav>
          </fieldset>
        ))}
        <button
          disabled={disabled || offline || !wav}
          onClick={() => send(true)}
        >
          {t("Kaydı ana rotayla gönder", "Send recording via primary route")}
        </button>
      </details>
      <fieldset disabled={disabled}>
        <label>
          {t("Sağlayıcı", "Provider")}
          <select
            value={index}
            onChange={(e) => {
              const i = Number(e.target.value);
              pick(i);
              useVault(false);
              setPassword("");
              endpoint(catalog[i][3]);
              secret("");
              setCustom("");
            }}
          >
            {catalog.map(([n], i) => (
              <option key={n} value={i}>
                {i === catalog.length - 1 ? t(n, "Custom speech endpoint") : n}
              </option>
            ))}
          </select>
        </label>
        {!model && (
          <input
            aria-label="Model"
            placeholder="Model"
            value={custom}
            maxLength={150}
            onChange={(e) => setCustom(e.target.value)}
          />
        )}
        <label>
          API URL
          <input
            type="url"
            maxLength={512}
            value={url}
            readOnly={kind !== "gateway" && !!fixed}
            onChange={(e) => {
              endpoint(e.target.value);
              useVault(false);
              secret("");
            }}
          />
        </label>
        {kind === "chirp" && (
          <details>
            <summary>Google OAuth</summary>
            <small>
              {t(
                "Bu adres ve dil için Google Cloud masaüstü istemcisi. Yerel kaydı kaldırmak Google iznini iptal etmez.",
                "Google Cloud desktop client for this endpoint and language. Removing local credentials does not revoke Google consent.",
              )}
            </small>
            <label>
              Client ID
              <input
                value={client}
                maxLength={256}
                onChange={(e) => setClient(e.target.value)}
              />
            </label>
            <label>
              Client secret
              <input
                type="password"
                autoComplete="off"
                value={password}
                maxLength={1024}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <nav>
              <button
                disabled={offline || !client || !url}
                onClick={() => authorize("googleConnect")}
              >
                {t("Google ile bağlan", "Connect Google")}
              </button>
              <button disabled={!url} onClick={() => authorize("googleForget")}>
                {t("Yerel yetkiyi sil", "Forget credentials")}
              </button>
            </nav>
            <label>
              <input
                type="checkbox"
                checked={useSaved}
                onChange={(e) => {
                  useVault(e.target.checked);
                  secret("");
                }}
              />
              {t(
                "Kayıtlı yetkiyi yenile ve kullan",
                "Refresh and use saved Google authorization",
              )}
            </label>
          </details>
        )}
        <input
          disabled={kind === "chirp" && useSaved}
          aria-label={t("Oturumluk anahtar", "Session key")}
          autoComplete="off"
          type="password"
          placeholder={
            kind === "chirp"
              ? "Google OAuth access token"
              : t("Oturumluk anahtar", "Session key")
          }
          value={key}
          maxLength={1200}
          onChange={(e) => secret(e.target.value)}
        />
        {!["assembly", "azure", "gemini", "alibaba"].includes(kind) && (
          <select
            aria-label={t("Ses dili", "Speech language")}
            value={language}
            onChange={(e) => lang(e.target.value)}
          >
            <option value="tr">Türkçe</option>
            <option value="en">English</option>
          </select>
        )}
        <label>
          WAV · PCM16 · 16 kHz · mono
          <input
            type="file"
            accept=".wav,audio/wav"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              const id = ++pending.current;
              setWave("");
              result("");
              tell("");
              try {
                if (file.size < 46 || file.size > 1440044) throw Error();
                const bytes = new Uint8Array(await file.arrayBuffer());
                let raw = "";
                for (let i = 0; i < bytes.length; i += 8192)
                  raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
                if (id === pending.current) setWave(btoa(raw));
              } catch {
                if (id === pending.current)
                  tell(
                    t(
                      "En fazla 45 saniyelik WAV seç.",
                      "Select a WAV up to 45 seconds.",
                    ),
                  );
              }
            }}
          />
        </label>
      </fieldset>
      {preview && <audio src={preview} controls />}
      <nav>
        <button disabled={busy || sending} onClick={() => void capture()}>
          {listening
            ? t("Kaydı bitir", "Finish recording")
            : t("Yeni kayıt", "New recording")}
        </button>
        <button
          disabled={
            disabled ||
            offline ||
            !wav ||
            !url ||
            !(model || custom) ||
            (!key && kind !== "gateway" && !(kind === "chirp" && useSaved))
          }
          onClick={() => void send()}
        >
          {offline
            ? t("Çevrimdışı", "Offline")
            : t("İncele ve gönder", "Review and send")}
        </button>
        {sending && (
          <button onClick={() => void window.talon.request({ type: "stop" })}>
            {t("Durdur", "Stop")}
          </button>
        )}
        <button
          disabled={disabled}
          onClick={() => {
            pending.current++;
            setWave("");
            result("");
            tell("");
            secret("");
          }}
        >
          {t("Kaydı ve anahtarı sil", "Clear recording and key")}
        </button>
      </nav>
      <p role="status">{message || text}</p>
      {text && (
        <button disabled={disabled} onClick={() => write(text)}>
          {t("Taslağa aktar", "Use as draft")}
        </button>
      )}
    </div>
  );
}
