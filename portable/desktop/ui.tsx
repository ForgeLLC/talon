import { DraftPanel } from "./provider-drafts-panel";
import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  X,
  Settings2,
  ShieldCheck,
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
import { listen } from "../../src/listen";
import { ExtraTools } from "./ExtraTools";
import { StudioPanel } from "./StudioPanel";
import { defaults, type Studio } from "./studio";
import {
  afterWake,
  dictate as appendPhrase,
  pronunciation,
  rewrite,
} from "../../src/voice";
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
interface QueuedTask {
  id: string;
  text: string;
  at: number;
  uncertain: boolean;
  next?: string;
  updated?: number;
  completed?: string[];
}
function Dock() {
  const [studio, setStudio] = useState<Studio>(defaults),
    [panel, setPanel] = useState(false);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  function closePanel() {
    setPanel(false);
    settingsTrigger.current?.focus();
  }
  function useProfile(target: (typeof presets)[number]) {
    const i = presets.findIndex(
      (p) => p.name === target.name && p.protocol === target.protocol,
    );
    if (i < 0) return;
    secret("");
    pick(i);
    endpoint(target.url);
    select(target.model);
  }
  function applyStudio(value: Studio) {
    setStudio(value);
    setDevice(value.voice[value.voice.profile].device);
    setContinuous(value.continuous);
    const selected = value.profiles.find((p) => p.label === value.preferred);
    if (selected) useProfile(selected.target);
  }
  async function persist(value: Studio) {
    const r = await call({ type: "studio", value });
    if (r.ok) {
      applyStudio(value);
      return true;
    }
    return false;
  }
  const [failed, setFailed] = useState("");
  const [tasks, setTasks] = useState<QueuedTask[]>([]);
  async function reloadTasks() {
    const r = await call({ type: "queue", action: "list" });
    if (r.ok && typeof r.value === "string" && r.value)
      setTasks(JSON.parse(r.value).items);
    else if (!r.ok && r.error === "vault")
      show(
        t(
          "Görevler için sistem anahtarlığını aç.",
          "Unlock the OS keyring for queued tasks.",
        ),
      );
  }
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

  const [display, setDisplay] = useState<number>(),
    [screens, setScreens] = useState<{ id: number; label: string }[]>([]),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [device, setDevice] = useState(""),
    [continuous, setContinuous] = useState(false),
    [partial, setPartial] = useState(""),
    [localActive, setLocal] = useState(false),
    [paused, setPaused] = useState(false),
    [spoken, setSpoken] = useState(""),
    [speaking, setSpeaking] = useState(false);
  const remoteAudio = useRef<HTMLAudioElement | null>(null);
  const [quiet, setQuiet] = useState("");
  const playback = useRef(0);
  function silence() {
    playback.current++;
    setQuiet("");
    setSpoken("");
    speechSynthesis.cancel();
    const old = remoteAudio.current;
    remoteAudio.current = null;
    if (old) {
      old.pause();
      URL.revokeObjectURL(old.src);
    }
    setSpeaking(false);
  }
  const assigned = (kind: keyof Studio["routes"]) =>
    studio.profiles.find((p) => p.label === studio.routes[kind])?.target;
  const activeProfile = { ...presets[preset], model, url };
  const helperTarget =
    model && url
      ? activeProfile
      : (assigned("plan") ?? assigned("vision") ?? activeProfile);
  const speechLang =
    studio.recognition === "auto" ? (tr ? "tr" : "en") : studio.recognition;
  const voiceOptions = {
    ...studio.voice,
    [studio.voice.profile]: { ...studio.voice[studio.voice.profile], device },
  };
  async function refresh() {
    await reloadTasks();
    const result = await call({ type: "screens" });
    if (result.ok && typeof result.value === "string" && result.value)
      setScreens(JSON.parse(result.value));
    try {
      setDevices(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "audioinput" && d.deviceId,
        ),
      );
    } catch {
      show(t("Mikrofon bulunamadı.", "Microphone unavailable."));
    }
  }
  const finishDictation = useRef<() => void>(() => {});
  async function dictate(id: number, fail: () => void) {
    let pending: string[] = [],
      finishing = false,
      working = false,
      preview = "",
      revision = 0;
    const processAudio = async () => {
      if (working) return;
      working = true;
      try {
        while (id === seq.current && (pending.length || preview)) {
          const final = pending.length > 0,
            version = revision;
          const wav = pending.shift() ?? preview;
          preview = "";
          const start = performance.now();
          const r = await call({ type: "audio", wav, lang: speechLang });
          if (id !== seq.current) return;
          if (r.ok && typeof r.value === "string") {
            const phrase = voiceOptions.wake
              ? afterWake(r.value, voiceOptions.wake)
              : r.value;
            if (!phrase) continue;
            if (final && voiceOptions.timing)
              show(
                t("Döküm", "Transcript") +
                  " · " +
                  Math.round(performance.now() - start) +
                  " ms",
              );
            if (final) {
              write((old) => appendPhrase(old, phrase, voiceOptions));
              setPartial("");
            } else if (revision === version) setPartial(phrase);
          } else if (final) show(errors.audio);
        }
      } catch {
        if (id === seq.current) show(errors.audio);
      } finally {
        working = false;
        if (finishing && id === seq.current) {
          work(false);
          setPartial("");
        }
      }
    };
    const end = await listen({
      options: voiceOptions,
      meter: () => {},
      audioGraph: () => {},
      echo: () => false,
      playing: () => speechSynthesis.speaking || !!remoteAudio.current,
      interrupt: () => {
        silence();
        setSpeaking(false);
      },
      lost: fail,
      dropped: () => show(t("Ses kesildi.", "Audio interrupted.")),
      preview: (audio) => {
        preview = audio;
        if (!audio) {
          revision++;
          setPartial("");
        } else void processAudio();
      },
      segment: (wav) => {
        revision++;
        preview = "";
        if (pending.length >= 5) {
          show(
            t(
              "Ses kuyruğu doldu. Son bölüm atlandı.",
              "Audio queue full. Last segment skipped.",
            ),
          );
          return;
        }
        pending.push(wav);
        void processAudio();
      },
    });
    finishDictation.current = () => {
      listening(false);
      preview = "";
      finishing = true;
      end.finish();
      if (!working) {
        work(false);
        setPartial("");
      }
    };
    return () => {
      pending = [];
      preview = "";
      end();
    };
  }
  const errors: Record<string, string> = {
    preview: t("Bu kipte yürütme kapalı.", "Execution disabled in this mode."),
    offline: t(
      "Çevrimdışı kilit açık. Ayarlar → Gizlilik.",
      "Offline lock is on. Settings → Privacy.",
    ),
    vault: t(
      "Sistem anahtar kasası kullanılamıyor.",
      "System vault unavailable.",
    ),
    budget: t("Aylık tahmini sınır doldu.", "Estimated monthly limit reached."),
    key: t(
      "Anahtarı Yönlendirme bölümünde kaydet.",
      "Store the key in Routing.",
    ),
    uncertain: t(
      "Son adım belirsiz. Sonucu kontrol et. Otomatik tekrar kapalı.",
      "Check the last step. Automatic replay is blocked.",
    ),
    full: t("Kuyruk dolu.", "Queue full."),
    desktop: t(
      "Erişilebilirlik izni, Wayland RemoteDesktop ve GlobalShortcuts portal izinleri, X11/xdotool/libXss veya kısayol kullanılamıyor.",
      "Check Accessibility permission, Wayland RemoteDesktop and GlobalShortcuts permissions, X11/xdotool/libXss and shortcut availability.",
    ),
    file: t(
      "Yeni bir dosya adı seç ve klasör iznini kontrol et.",
      "Choose a new file name and check write access.",
    ),
    browser: t(
      "Önce bir HTTPS sayfası aç veya gezinmeyi kontrol et.",
      "Open an HTTPS page first or check navigation.",
    ),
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
        if (r.value.saved) {
          const target = r.value.saved;
          const i = presets.findIndex(
            (item) =>
              item.name === target.name && item.protocol === target.protocol,
          );
          if (i >= 0) {
            pick(i);
            endpoint(target.url);
            select(target.model);
          }
        }
        if (r.value.studio) applyStudio(r.value.studio);
        if (r.value.recovery) {
          show(
            r.value.language === "tr"
              ? "Önceki açılış tamamlanmadı. Denetim bölümünden Normal kipi seçerek çık."
              : "Previous launch incomplete. Select Normal in Controls to leave recovery mode.",
          );
          await resize(true);
        }
        await call({ type: "ready" });
        if (r.value.smoke) {
          const job = await call({
            type: "local",
            text: "system",
            preview: false,
          });
          const screens = await call({ type: "screens" });
          const expanded = await call({ type: "resize", expanded: true });
          const collapsed = await call({ type: "resize", expanded: false });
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
            screens.ok &&
            expanded.ok &&
            collapsed.ok &&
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
    window.dispatchEvent(new Event("talon-stop"));
    ++seq.current;
    stopMic.current();
    silence();
    setSpeaking(false);
    setLocal(false);
    setPaused(false);
    setPartial("");
    listening(false);
    void call({ type: "stop" });
    work(false);
    if (busy) show(errors.cancelled);
  }
  async function run(request: Request) {
    const id = ++seq.current;
    setFailed("");
    work(true);
    show("");
    setLocal(
      (request.type === "local" && !request.preview) ||
        (request.type === "queue" && request.action === "run"),
    );
    setPaused(false);
    setSpeaking(false);
    silence();
    try {
      const r = await call(request);
      if (seq.current !== id) return;
      if (!r.ok) {
        if (
          request.type === "chat" &&
          r.error === "chat" &&
          studio.routes.fallback
        )
          setFailed(request.text);
        if (request.type === "queue") void reloadTasks();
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
      if (request.type === "queue") {
        const { items, message } = JSON.parse(r.value);
        setTasks(items);
        show(message || t("Kuyruk güncellendi.", "Queue updated."));
        return;
      }
      if (request.type === "audio") {
        write(rewrite(r.value, voiceOptions));
        show(
          t(
            "Duyulan metni kontrol et ve gönder.",
            "Review the transcript before sending.",
          ),
        );
      } else show(r.value);
      if (request.type === "install" && prefs)
        setPrefs({
          ...prefs,
          installed: true,
          whisper: request.pack ?? "base",
        });
    } catch {
      if (seq.current === id) show(t("Bağlantı kesildi.", "Connection lost."));
    } finally {
      if (seq.current === id) {
        work(false);
        setLocal(false);
      }
    }
  }
  async function voice() {
    if (mic && continuous) {
      finishDictation.current();
      return;
    }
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
      const end = continuous
        ? await dictate(id, fail)
        : await record(
            (wav) => {
              if (id !== seq.current) return;
              listening(false);
              void run({ type: "audio", wav, lang: speechLang });
            },
            fail,
            undefined,
            device,
          );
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
              target: assigned("chat") ?? activeProfile,
              key: assigned("chat") ? "" : key,
            }
          : { type: "local", text, preview },
      );
  }
  async function read() {
    silence();
    const ticket = seq.current;
    const session = playback.current;
    const stale = () => ticket !== seq.current || session !== playback.current;
    async function allowed() {
      const r = await call({ type: "speechStatus" }).catch(() => null);
      if (stale()) return false;
      if (r?.ok && r.value === "clear") return true;
      setQuiet(
        r?.ok && r.value === "meeting"
          ? t(
              "Görüşme algılandı. Yanıt sessiz.",
              "Meeting detected. Reply muted.",
            )
          : t(
              "Görüşme durumu doğrulanamadı. Yanıt sessiz.",
              "Cannot check meetings. Reply muted.",
            ),
      );
      return false;
    }
    if (!(await allowed())) return;
    if (studio.routes.tts) {
      const text = pronunciation(output, studio.voice.pronounce).spoken;
      if (text.length > 4096) {
        show(
          t(
            "Seslendirme sınırı 4096 karakter.",
            "Speech is limited to 4096 characters.",
          ),
        );
        return;
      }
      const id = ticket;
      work(true);
      try {
        const r = await call({ type: "provider", action: "speak", text });
        if (stale()) return;
        if (!r.ok) {
          show(
            errors[r.error] ||
              t(
                "Seslendirme profili veya MP3 çıktısı hatalı.",
                "Check the speech profile and MP3 output.",
              ),
          );
          return;
        }
        if (typeof r.value !== "string") throw Error();
        if (!(await allowed())) return;
        const audio = new Audio(
          URL.createObjectURL(
            new Blob([Uint8Array.from(atob(r.value), (c) => c.charCodeAt(0))], {
              type: "audio/mpeg",
            }),
          ),
        );
        audio.playbackRate = studio.voice.pace;
        remoteAudio.current = audio;
        audio.onended = audio.onerror = () => {
          if (remoteAudio.current === audio) silence();
        };
        setSpeaking(true);
        await audio.play();
      } catch {
        if (!stale()) {
          silence();
          show(t("Ses oynatılamadı.", "Playback failed."));
        }
      } finally {
        if (seq.current === id) work(false);
      }
      return;
    }
    const v = speechSynthesis
      .getVoices()
      .find(
        (v) =>
          v.localService &&
          (studio.speechVoice
            ? v.voiceURI === studio.speechVoice
            : v.lang.startsWith(tr ? "tr" : "en")),
      );
    if (!v) {
      show(
        t("Türkçe yerel ses bulunamadı.", "No local English voice installed."),
      );
      return;
    }
    const u = new SpeechSynthesisUtterance(
      pronunciation(output, studio.voice.pronounce).spoken,
    );
    u.rate = studio.voice.pace;
    u.voice = v;
    u.onboundary = (e) => {
      if (session !== playback.current) return;
      if (e.name === "word") {
        const word = u.text.slice(e.charIndex).match(/^\S+/u)?.[0];
        if (word) setSpoken(word);
      }
    };
    u.onend = u.onerror = () => {
      if (session !== playback.current) return;
      setSpeaking(false);
      setSpoken("");
    };
    setSpeaking(true);
    speechSynthesis.speak(u);
  }
  const commandInput = useRef<HTMLTextAreaElement>(null);
  const [focusInput, requestFocus] = useState(false);
  useEffect(() => {
    if (focusInput && expanded && !panel && commandInput.current) {
      commandInput.current.focus();
      requestFocus(false);
    }
  }, [focusInput, expanded, panel]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        (!event.ctrlKey && !event.metaKey)
      )
        return;
      const key = event.key.toLowerCase();
      if (key === ".") {
        event.preventDefault();
        stop();
        if (panel) closePanel();
        return;
      }
      if (busy || !prefs) return;
      if (key === "," || key === "k") {
        event.preventDefault();
        if (!expanded) void resize(true);
        if (key === ",") setPanel(!expanded || !panel);
        else {
          setPanel(false);
          requestFocus(true);
        }
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  useEffect(() => {
    function clearSession() {
      ++seq.current;
      stopMic.current();
      silence();
      secret("");
      write("");
      show("");
      setPartial("");
      setTasks([]);
      void call({ type: "stop" }).catch(() => {});
    }
    window.addEventListener("pagehide", clearSession);
    return () => window.removeEventListener("pagehide", clearSession);
  }, []);
  const state = speaking
    ? t("Konuşuyor", "Speaking")
    : paused
      ? t("Bekliyor", "Paused")
      : mic
        ? t("Dinliyor", "Listening")
        : busy
          ? t("İşleniyor", "Working")
          : t("Hazır", "Ready");
  return (
    <main
      data-reduced={studio.reduced}
      data-large={studio.largeText}
      data-expanded={expanded}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (panel) closePanel();
          else if (busy) stop();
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
        {expanded && prefs?.space && (
          <small>
            ·{" "}
            {prefs.space === "work"
              ? t("İş", "Work")
              : prefs.space === "study"
                ? t("Eğitim", "Study")
                : t("Kişisel", "Personal")}
          </small>
        )}
        <aside />
        {expanded && prefs && (
          <>
            <button
              title={t("Ayarlar", "Settings")}
              aria-keyshortcuts="Control+, Meta+,"
              ref={settingsTrigger}
              aria-pressed={panel}
              disabled={busy}
              onClick={() => setPanel(!panel)}
            >
              <Settings2 />
              {studio.offline && <ShieldCheck />}
            </button>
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
        {(expanded || busy || speaking) && (
          <button
            aria-keyshortcuts="Control+. Meta+."
            title={t("Durdur", "Stop")}
            onClick={stop}
          >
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
      {expanded && panel && (
        <StudioPanel
          tr={tr}
          space={prefs?.space ?? "personal"}
          initial={studio}
          target={{ ...presets[preset], model, url }}
          apply={persist}
          close={closePanel}
        />
      )}
      {expanded && !panel && (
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
            <button
              disabled={busy}
              onClick={() => run({ type: "ocr", display })}
            >
              <ScanText /> {t("Yerel OCR", "Local OCR")}
            </button>
          </nav>
          <details
            onToggle={(e) => {
              if (e.currentTarget.open) void refresh();
            }}
          >
            <summary>
              {t(
                "Araçlar · Ekran, ses, tarayıcı ve geçmiş",
                "Tools · Displays, voice, browser and history",
              )}
            </summary>
            <nav>
              <select
                disabled={busy}
                aria-label={t("Ekran", "Display")}
                value={display ?? ""}
                onChange={(e) =>
                  setDisplay(
                    e.target.value ? Number(e.target.value) : undefined,
                  )
                }
              >
                <option value="">{t("Çubuğun ekranı", "Bar display")}</option>
                {screens.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                disabled={busy}
                onClick={() =>
                  run({ type: "mark", display, text: text.slice(0, 120) })
                }
              >
                {t("Merkezi işaretle", "Mark center")}
              </button>
              <button disabled={busy} onClick={refresh}>
                {t("Yenile", "Refresh")}
              </button>
              <select
                disabled={busy}
                value={device}
                aria-label={t("Mikrofon", "Microphone")}
                onChange={(e) => setDevice(e.target.value)}
              >
                <option value="">
                  {t("Varsayılan mikrofon", "Default microphone")}
                </option>
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Mic " + (i + 1)}
                  </option>
                ))}
              </select>
              <label>
                <input
                  disabled={busy}
                  type="checkbox"
                  checked={continuous}
                  onChange={(e) => setContinuous(e.target.checked)}
                />
                {t("Sürekli dikte", "Continuous dictation")}
              </label>
            </nav>
            <small>
              {t(
                "Aşağıya HTTPS adresi veya aranacak sözcüğü yaz.",
                "Enter an HTTPS URL or search term below.",
              )}
            </small>
            <nav>
              {(
                ["open", "back", "forward", "find", "read", "close"] as const
              ).map((action, i) => (
                <button
                  key={action}
                  disabled={busy}
                  onClick={() => run({ type: "browser", action, text })}
                >
                  {
                    (tr
                      ? [
                          "Siteyi aç",
                          "Geri",
                          "İleri",
                          "Bul",
                          "Sayfayı oku",
                          "Siteyi kapat",
                        ]
                      : [
                          "Open site",
                          "Back",
                          "Forward",
                          "Find",
                          "Read page",
                          "Close site",
                        ])[i]
                  }
                </button>
              ))}
            </nav>
            <nav>
              <button
                disabled={busy}
                onClick={() => run({ type: "history", clear: false })}
              >
                {t("Son 50 yerel komut", "Last 50 local commands")}
              </button>
              <button
                disabled={busy}
                onClick={() => run({ type: "history", clear: true })}
              >
                {t("Geçmişi temizle", "Clear history")}
              </button>
              <button
                disabled={busy || !(output || text)}
                onClick={() => run({ type: "export", text: output || text })}
              >
                {output
                  ? t("Sonucu kaydet", "Save output")
                  : t("Taslağı kaydet", "Save draft")}
              </button>
            </nav>
            <small>
              {t(
                "Hedefe geç ve Ctrl+Alt+Y ile onayla · 20 sn",
                "Switch to the target and confirm with Ctrl+Alt+Y · 20s",
              )}
            </small>
            <nav>
              {(["click", "up", "down", "type"] as const).map((action, i) => (
                <button
                  key={action}
                  disabled={busy || (action === "type" && !text)}
                  onClick={() =>
                    run({
                      type: "desktop",
                      action,
                      text: action === "type" ? text : "",
                    })
                  }
                >
                  {
                    (tr
                      ? ["Tıkla", "Yukarı", "Aşağı", "Metni yaz"]
                      : ["Click", "Scroll up", "Scroll down", "Type text"])[i]
                  }
                </button>
              ))}
            </nav>
            <nav>
              <button
                disabled={busy || chat || !text.trim()}
                onClick={() => run({ type: "queue", action: "add", text })}
              >
                {t("Yerel komutu sıraya ekle", "Queue local command")}
              </button>
              <button disabled={busy} onClick={() => void reloadTasks()}>
                {t("Kuyruğu yenile", "Refresh queue")} · {tasks.length}
              </button>
            </nav>
            {tasks.map((item) => (
              <nav key={item.id}>
                <small>
                  {item.updated && new Date(item.updated).toLocaleString()}{" "}
                  {item.completed?.join(" → ")}{" "}
                  {item.next && t("Sıradaki · ", "Next · ") + item.next}
                  <br />
                  {item.text} ·{" "}
                  {item.uncertain
                    ? t(
                        "Sonuç belirsiz · Tekrar engellendi",
                        "Uncertain · Retry blocked",
                      )
                    : t("Tamamlanan", "Completed") + " " + item.at}
                </small>
                {item.uncertain && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          t(
                            "Sonucu kontrol ettin mi? Adım tekrar edilmeyecek.",
                            "Verified the result? This step will be skipped.",
                          ),
                        )
                      )
                        void run({
                          type: "queue",
                          action: "verify",
                          id: item.id,
                        });
                    }}
                  >
                    {t("Sonucu doğruladım", "Verified result")}
                  </button>
                )}
                <button
                  disabled={busy || item.uncertain}
                  onClick={() =>
                    run({ type: "queue", action: "run", id: item.id })
                  }
                >
                  {item.at ? t("Devam", "Resume") : t("Başlat", "Start")}
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    run({ type: "queue", action: "remove", id: item.id })
                  }
                >
                  {t("Kaldır", "Remove")}
                </button>
              </nav>
            ))}
          </details>
          <ExtraTools
            install={(pack) => run({ type: "install", pack })}
            text={text}
            output={output}
            show={show}
            write={write}
            busy={busy}
            tr={tr}
            target={helperTarget}
            planModel={assigned("plan")?.model}
            visionModel={assigned("vision")?.model}
            visionUrl={assigned("vision")?.url}
            apiKey={helperTarget === activeProfile ? key : ""}
            display={display}
            offline={studio.offline}
          />
          {chat && assigned("chat") && (
            <small>
              {t("Sabit sohbet rotası", "Pinned chat route")} ·{" "}
              {studio.routes.chat} · {assigned("chat")?.model} ·{" "}
              {assigned("chat")?.url}
            </small>
          )}
          {chat && (
            <DraftPanel
              tr={tr}
              offline={studio.offline}
              busy={busy}
              write={write}
              show={show}
              text={text}
              target={assigned("chat") ?? activeProfile}
              apiKey={assigned("chat") ? "" : key}
              fallback={
                failed && failed === text ? assigned("fallback") : undefined
              }
              onFallback={() => setFailed("")}
            />
          )}
          {chat && studio.profiles.length > 0 && (
            <nav className="examples">
              {studio.profiles.map((p) => (
                <button
                  key={p.label}
                  disabled={busy}
                  aria-pressed={
                    p.target.model === model &&
                    p.target.url === url &&
                    p.target.name === presets[preset].name
                  }
                  onClick={() => useProfile(p.target)}
                >
                  {p.label}
                </button>
              ))}
            </nav>
          )}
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
              <button
                type="button"
                onClick={() =>
                  run({
                    type: "profile",
                    target: { ...presets[preset], model, url },
                  })
                }
              >
                {t("Anahtarsız kaydet", "Save without key")}
              </button>
              <button
                type="button"
                onClick={() => {
                  secret("");
                  void run({ type: "profile", target: null });
                }}
              >
                {t("Kaydı unut", "Forget saved model")}
              </button>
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
            ref={commandInput}
            aria-keyshortcuts="Control+k Meta+k"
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
              <button
                disabled={busy || studio.offline}
                title={studio.offline ? errors.offline : undefined}
                onClick={() => run({ type: "install" })}
              >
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
          {localActive && (
            <button
              onClick={async () => {
                if ((await call({ type: "pause", paused: !paused })).ok)
                  setPaused(!paused);
              }}
            >
              {paused
                ? t("Devam", "Resume")
                : t("Sonraki adımdan önce duraklat", "Pause before next step")}
            </button>
          )}
          {mic && continuous && studio.voice.wake && (
            <small>
              {t("Uyandırma sözü", "Wake phrase")} · {studio.voice.wake}
            </small>
          )}
          {quiet && <small role="status">{quiet}</small>}
          {speaking && spoken && <mark>{spoken}</mark>}
          <article aria-live="polite">
            {busy
              ? partial || output || state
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
              onClick={() => {
                silence();
                setSpeaking(false);
              }}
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
