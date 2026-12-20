import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  X,
  ChevronUp,
  Mic,
  Square,
  ArrowUp,
  Sun,
  Moon,
  ScanText,
  Download,
  Volume2,
  GripVertical,
} from "lucide-react";
import { record } from "../../src/audio";
import { presets } from "../../src/profile";
import type { Settings, Request, Result } from "./shared";
import "./style.css";
declare global {
  interface Window {
    talon: { request: (r: Request | "test-passed") => Promise<Result> };
  }
}
const call = window.talon.request;
function Dock() {
  const [prefs, setPrefs] = useState<Settings>(),
    [expanded, expand] = useState(false),
    [text, write] = useState(""),
    [output, show] = useState(""),
    [busy, work] = useState(false),
    [mic, listening] = useState(false);
  const [chat, mode] = useState(false),
    [preset, pick] = useState(0),
    [url, endpoint] = useState(presets[0].url),
    [model, select] = useState(""),
    [key, secret] = useState("");
  const stopMic = useRef<() => void>(() => {}),
    seq = useRef(0);
  const tr = prefs?.language === "tr",
    t = (a: string, b: string) => (tr ? a : b);
  const errors: Record<string, string> = {
    cancelled: t("Durduruldu.", "Stopped."),
    commands: t(
      "Komut tanınmadı. Aşağıdaki örnekleri dene.",
      "Unknown command. Try an example below.",
    ),
    download: t(
      "İndirme veya dosya doğrulama başarısız.",
      "Download or file verification failed.",
    ),
    chat: t(
      "Sunucu, model veya anahtarı kontrol et.",
      "Check endpoint, model and key.",
    ),
    invalid: t(
      "Alanları ve sunucu adresini kontrol et.",
      "Check fields and endpoint.",
    ),
    screen: t(
      "Ekran iznini ve seçili ekranı kontrol et.",
      "Check screen permissions and selection.",
    ),
    ocr: t(
      "OCR çalışmadı. Linux için Tesseract ve tur+eng gerekli.",
      "OCR failed. Linux requires Tesseract and English language data.",
    ),
    audio: t(
      "Ses çözümlenemedi. Tekrar dene.",
      "Transcription failed. Please try again.",
    ),
    model: t("Önce Whisper Base indir.", "Download Whisper Base first."),
  };
  useEffect(() => {
    void call({ type: "settings" })
      .then(async (r) => {
        if (!r.ok || typeof r.value === "string") throw Error();
        setPrefs(r.value);
        if (r.value.smoke) {
          const job = await call({
            type: "local",
            text: "system",
            preview: false,
          });
          const preview = await call({
            type: "local",
            text: "calculator",
            preview: true,
          });
          const invalid = await call({
            type: "local",
            text: "shell",
            preview: false,
          });
          if (
            job.ok &&
            typeof job.value === "string" &&
            job.value.includes("CPU") &&
            preview.ok &&
            !invalid.ok
          )
            await call("test-passed");
        }
      })
      .catch(() => show("Talon · IPC error"));
  }, []);
  useEffect(() => {
    document.documentElement.lang = tr ? "tr" : "en";
    document.documentElement.dataset.theme =
      prefs?.dark === false ? "light" : "dark";
  }, [prefs, tr]);
  async function save(language: "tr" | "en", dark: boolean) {
    if (!prefs) return;
    const r = await call({ type: "save", language, dark });
    if (r.ok) setPrefs({ ...prefs, language, dark });
    else show(t("Kaydedilemedi.", "Could not save settings."));
  }
  async function resize(open: boolean) {
    if ((await call({ type: "resize", expanded: open })).ok) expand(open);
  }
  function stop() {
    ++seq.current;
    stopMic.current();
    speechSynthesis.cancel();
    listening(false);
    void call({ type: "stop" });
    work(false);
    show(errors.cancelled);
  }
  async function run(request: Request) {
    const id = ++seq.current;
    work(true);
    show("");
    speechSynthesis.cancel();
    try {
      const r = await call(request);
      if (seq.current !== id) return;
      if (!r.ok) {
        show(
          errors[r.error] ||
            t(
              "İşlem tamamlanamadı. İzinleri kontrol et.",
              "Action failed. Check permissions and installed tools.",
            ),
        );
        return;
      }
      if (typeof r.value !== "string") return;
      if (request.type === "audio") {
        write(r.value);
        show(
          t(
            "Duyulan metni kontrol et ve gönder.",
            "Review the transcript before sending.",
          ),
        );
      } else show(r.value);
      if (request.type === "install" && prefs)
        setPrefs({ ...prefs, installed: true });
    } catch {
      if (seq.current === id) show(t("Bağlantı kesildi.", "Connection lost."));
    } finally {
      if (seq.current === id) work(false);
    }
  }
  async function voice() {
    if (mic) {
      stopMic.current();
      return;
    }
    const id = ++seq.current;
    work(true);
    const fail = () => {
      if (id === seq.current) {
        listening(false);
        work(false);
        show(
          t(
            "Mikrofon iznini ve aygıtı kontrol et.",
            "Check microphone permission and input device.",
          ),
        );
      }
    };
    try {
      const end = await record((wav) => {
        if (id !== seq.current) return;
        listening(false);
        void run({ type: "audio", wav, lang: tr ? "tr" : "en" });
      }, fail);
      if (id !== seq.current) {
        end();
        return;
      }
      stopMic.current = end;
      listening(true);
    } catch {
      fail();
    }
  }
  function submit(preview = false) {
    if (!busy && text.trim())
      void run(
        chat
          ? {
              type: "chat",
              text,
              target: { ...presets[preset], model, url },
              key,
            }
          : { type: "local", text, preview },
      );
  }
  function read() {
    const v = speechSynthesis
      .getVoices()
      .find((v) => v.localService && v.lang.startsWith(tr ? "tr" : "en"));
    if (!v) {
      show(
        t("Türkçe yerel ses bulunamadı.", "No local English voice installed."),
      );
      return;
    }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(output);
    u.voice = v;
    speechSynthesis.speak(u);
  }
  const state = mic
    ? t("Dinliyor", "Listening")
    : busy
      ? t("İşleniyor", "Working")
      : t("Hazır", "Ready");
  return (
    <main
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (busy) stop();
          else void resize(false);
        }
      }}
    >
      <header>
        <GripVertical size={18} />
        <button
          className="brand"
          aria-expanded={expanded}
          onClick={() => resize(!expanded)}
        >
          <img src="./mark.svg" alt="" />
          Talon
        </button>
        <span role="status">{prefs ? state : output || "…"}</span>
        <aside />
        {expanded && prefs && (
          <>
            <button
              title="Türkçe / English"
              disabled={busy}
              onClick={() => save(tr ? "en" : "tr", prefs.dark)}
            >
              {tr ? "EN" : "TR"}
            </button>
            <button
              title={t("Tema", "Theme")}
              onClick={() => save(prefs.language, !prefs.dark)}
            >
              {prefs.dark ? <Sun /> : <Moon />}
            </button>
          </>
        )}
        {busy && (
          <button title={t("Durdur", "Stop")} onClick={stop}>
            <Square />
          </button>
        )}
        {expanded && (
          <button title={t("Küçült", "Collapse")} onClick={() => resize(false)}>
            <ChevronUp />
          </button>
        )}
        <button
          title={t("Kapat", "Quit")}
          onClick={() => call({ type: "quit" })}
        >
          <X />
        </button>
      </header>
      {expanded && (
        <section>
          <nav>
            <button
              disabled={busy}
              aria-pressed={!chat}
              onClick={() => mode(false)}
            >
              {t("Yerel komut", "Local command")}
            </button>
            <button
              disabled={busy}
              aria-pressed={chat}
              onClick={() => mode(true)}
            >
              {t("Modele sor", "Ask a model")}
            </button>
            <aside />
            <button disabled={busy} onClick={() => run({ type: "ocr" })}>
              <ScanText /> {t("Yerel OCR", "Local OCR")}
            </button>
          </nav>
          {chat ? (
            <fieldset disabled={busy}>
              <select
                aria-label={t("Sağlayıcı", "Provider")}
                value={preset}
                onChange={(e) => {
                  const i = Number(e.target.value);
                  pick(i);
                  secret("");
                  endpoint(presets[i].url);
                  select("");
                }}
              >
                {presets.map((p, i) => (
                  <option key={p.name} value={i}>
                    {i === 5 ? t("Özel API", "Custom API") : p.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="API URL"
                value={url}
                placeholder="https://…"
                onChange={(e) => {
                  endpoint(e.target.value);
                  secret("");
                }}
              />
              <input
                placeholder={t("Model kimliği", "Model ID")}
                aria-label="Model"
                value={model}
                onChange={(e) => select(e.target.value)}
              />
              <input
                type="password"
                autoComplete="off"
                aria-label="API key"
                placeholder={t(
                  "API anahtarı · Oturumluk",
                  "API key · Session only",
                )}
                value={key}
                onChange={(e) => secret(e.target.value)}
              />
            </fieldset>
          ) : (
            <>
              <nav className="examples">
                {(tr
                  ? ["Sistem", "Hesap makinesi", "Metin editörü", "Belge"]
                  : ["System", "Calculator", "Editor", "Document"]
                ).map((s) => (
                  <button disabled={busy} key={s} onClick={() => write(s)}>
                    {s}
                  </button>
                ))}
              </nav>
              <small>
                {t(
                  "Adımları virgülle ayır. Örnek: Sistem, 500 ms bekle, Hesap makinesi",
                  "Separate steps with commas. Try System, wait 500 ms, Calculator",
                )}
              </small>
            </>
          )}
          <textarea
            disabled={busy}
            aria-label={t("Komut", "Command")}
            placeholder={t("Talon’a yaz…", "Type a request…")}
            value={text}
            maxLength={chat ? 6000 : 600}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <nav>
            {prefs?.installed ? (
              <button disabled={busy && !mic} onClick={voice}>
                {mic ? <Square /> : <Mic />}
                {mic
                  ? t("Kaydı bitir", "Finish recording")
                  : t("Sesli giriş", "Voice input")}
              </button>
            ) : (
              <button disabled={busy} onClick={() => run({ type: "install" })}>
                <Download /> Whisper Base · 148 MB
              </button>
            )}
            <aside />
            {!chat && (
              <button
                disabled={busy || !text.trim()}
                onClick={() => submit(true)}
              >
                {t("Önizle", "Preview")}
              </button>
            )}
            <button
              className="primary"
              disabled={busy || !text.trim()}
              onClick={() => submit()}
            >
              {chat ? t("Gönder", "Send") : t("Çalıştır", "Run")}
              <ArrowUp />
            </button>
          </nav>
          <article aria-live="polite">
            {busy
              ? state
              : output ||
                t(
                  "Metin, CSV veya Markdown dosyası için Belge’yi seç. İçerik cihazında kalır.",
                  "Select Document to inspect a text, CSV or Markdown file on this device.",
                )}
          </article>
          <footer>
            <small>
              {chat
                ? t(
                    "Yalnızca gönderdiğin mesaj modele gider.",
                    "Only the submitted message goes to the model.",
                  )
                : t("Yerel işlem · Cihazında", "Local · On this device")}
            </small>
            <aside />
            <button
              disabled={busy || !output}
              title={t("Seslendir", "Read aloud")}
              onClick={read}
            >
              <Volume2 />
            </button>
            <button
              title={t("Sesi durdur", "Stop speech")}
              onClick={() => speechSynthesis.cancel()}
            >
              <Square />
            </button>
          </footer>
        </section>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Dock />);
