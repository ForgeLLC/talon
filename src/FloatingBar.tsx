import { ui } from "./locale";
import { DockApproval } from "./DockApproval";
import { registerQuestions, type DockQuestion } from "./dockQuestion";
import { askDock } from "./dockQuestion";
import { DisplayedMark } from "./ScreenReview";
import { pointerCommand } from "./pointerCommands";
import { modeLabels } from "./operation";
import { anchor } from "./anchors";
import { guardAction as guardRepeat } from "./outcomes";
import { useWorkload } from "./workload";
import { useResourceGuard, releaseModel } from "./resourceGuard";
import { demoCommand, noteStep, useDemo } from "./demo";
import { useDocumentTask, cancelDocument } from "./documentTask";
import { clearFrame } from "./screen";
import { guided, navigation } from "./deskVoice";
import {
  literal,
  revised,
  forbidden,
  needsVoiceConfirmation,
} from "./strategy";
import {
  matchesEcho,
  wavWordCues,
  speechChunk,
  learnedPair,
  spokenNumbers,
  splitPartial,
  captionIndex,
} from "./voiceLanguage";
import type { Preferences } from "./preferences";
import { ThemeButton } from "./Theme";
import { capture } from "./screen";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUp,
  Maximize2,
  Mic,
  Square,
  X,
  ChevronDown,
  AudioLines,
  Monitor,
  Volume2,
  VolumeX,
  Infinity as Loop,
} from "lucide-react";
import { record } from "./audio";
import { listen } from "./listen";
import { narrate } from "./preferences";
import { followReading } from "./screen";
import {
  afterWake,
  correction,
  dictate,
  readableNumbers,
  pronunciation,
  rewrite,
  words,
} from "./voice";
import {
  brainDestination,
  normalize,
  prepareCommand,
  finishCommand,
} from "./commands";
import mark from "../assets/mark-white.svg";
import darkMark from "../assets/mark-black.svg";
import { GripVertical, ListTodo, Settings2 } from "lucide-react";
import Orb from "./Orb";
import { useJobJournal } from "./jobJournal";
import { JobJournal } from "./DockJournal";
import { screenQuestion, clearInk } from "./screenIntent";
import "./floating.css";
interface Props {
  chooseMic: (device: string) => Promise<void>;
  focusLabel: string;
  learn: (dictionary: string) => Promise<void>;
  prefs: Preferences;
  cycle: () => void;
  taskModel: string;
  visionModel: string;
  speech?: string;
  speakerProfile?: string;
  recognize: (audio: string) => Promise<string>;
  busy: boolean;
  reply: string;
  error: string;
  expand: (brain?: "plan" | "visual") => void;
  send: (
    s: string,
    context?: { image?: string; ocr?: string },
    speechTicket?: string,
    active?: () => boolean,
    followVision?: boolean,
  ) => Promise<string | undefined>;
  clear: () => void;
}
type Mode = "off" | "local" | "text" | "image";
export function FloatingBar({
  chooseMic,
  focusLabel,
  learn,
  prefs,
  cycle,
  taskModel,
  visionModel,
  speech,
  speakerProfile,
  recognize,
  busy,
  reply,
  error,
  expand,
  send,
  clear,
}: Props) {
  const journal = useJobJournal(prefs);
  const [question, setQuestion] = useState<DockQuestion>();
  useEffect(() => registerQuestions(setQuestion), []);
  const [compact, fold] = useState(true),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [sound, setSound] = useState(false),
    [failure, failState] = useState(false);
  const activeTask = useRef(false);
  const remainingVoice = useRef(""),
    pausedVoice = useRef(""),
    voiceExpiry = useRef(0);
  function forgetVoice() {
    clearTimeout(voiceExpiry.current);
    pausedVoice.current = "";
    remainingVoice.current = "";
  }
  function continueVoice() {
    const text = pausedVoice.current;
    forgetVoice();
    if (text) {
      setShow(true);
      setNotice(text);
      void speak(text, true);
    } else {
      fold(false);
      setAudioPanel(false);
      configure(false);
      toggleJobs(true);
    }
  }
  const [audioPanel, setAudioPanel] = useState(false);
  function collapse() {
    configure(false);
    toggleJobs(false);
    setAudioPanel(false);
    fold(true);
  }
  async function devicesList() {
    setAudioPanel(true);
    configure(false);
    toggleJobs(false);
    setShow(false);
    try {
      setDevices(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "audioinput" && d.deviceId,
        ),
      );
    } catch {
      setAudioPanel(false);
      setNotice(
        ui("Ses cihazları listelenemedi. Windows mikrofon iznini denetle."),
      );
      setShow(true);
      failState(true);
    }
  }
  const [phase, setPhase] = useState<
    "idle" | "permission" | "recording" | "processing"
  >("idle");
  const [hotkey, setHotkey] = useState(""),
    [draft, setDraft] = useState(""),
    [show, setShow] = useState(false),
    [notice, setNotice] = useState(""),
    [heard, setHeard] = useState("");
  const [live, setLive] = useState(false),
    [mode, setMode] = useState<Mode>("off"),
    [speaker, setSpeaker] = useState(false),
    [settings, configure] = useState(false);
  const activateLive = useRef(false);
  const level = useRef<HTMLButtonElement>(null),
    stop = useRef<(() => void) | null>(null),
    generation = useRef(0);
  const listenContext = useRef<AudioContext | null>(null);
  const echo = useRef<{ samples: Float32Array; close: () => void } | null>(
    null,
  );
  function clearReference() {
    echo.current?.close();
    echo.current = null;
  }
  function monitorOutput(player: HTMLAudioElement) {
    const ctx = listenContext.current;
    if (!ctx || ctx.state !== "running" || !prefs.voice.interrupt) return;
    // Tap the actual output after tempo and emphasis, on the microphone clock.
    const node = new AudioWorkletNode(ctx, "speech-frames");
    const source = ctx.createMediaElementSource(player);
    source.connect(ctx.destination);
    source.connect(node);
    node.connect(ctx.destination);
    const samples = new Float32Array(6656);
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      samples.copyWithin(0, data.length);
      samples.set(data, samples.length - data.length);
    };
    echo.current = {
      samples,
      close() {
        node.port.postMessage("stop");
        node.port.close();
        node.disconnect();
        source.disconnect();
      },
    };
  }
  const playback = useRef<HTMLAudioElement | null>(null),
    voiceId = useRef(0);
  const learned = useRef(prefs.voice.dictionary);
  useEffect(() => {
    learned.current = prefs.voice.dictionary;
  }, [prefs.voice.dictionary]);
  const draftPlan = useRef<ReturnType<typeof prepareCommand>>(undefined),
    previousPreview = useRef(""),
    [stable, setStable] = useState("");
  const [preview, setPreview] = useState(""),
    [loss, setLoss] = useState(""),
    [caption, setCaption] = useState<{
      tokens: string[];
      index: number;
      exact: boolean;
    } | null>(null),
    [times, setTimes] = useState<number[]>([]);
  const previewJob = useRef<Promise<void> | null>(null),
    revision = useRef(0),
    segmentNumber = useRef(0),
    draftRef = useRef("");
  const pending = useRef<
      {
        audio: string;
        quiet: number;
        ended: number;
        wake: string;
        plan?: ReturnType<typeof prepareCommand>;
      }[]
    >([]),
    running = useRef(false),
    lastVisible = useRef("");
  const work = useWorkload(),
    guard = useResourceGuard(),
    [jobs, toggleJobs] = useState(false);
  const locked = busy || !!journal.active || phase !== "idle",
    content = error || notice || reply,
    visible =
      !compact &&
      (audioPanel ||
        jobs ||
        settings ||
        (show && !!content && (!locked || !!caption)));
  useEffect(() => {
    if (prefs.focus > Date.now()) {
      silence();
      return;
    }
    if (!prefs.meeting) return;
    let disposed = false;
    let checking = false;
    const timer = window.setInterval(async () => {
      if (!playback.current || checking) return;
      checking = true;
      const playing = playback.current;
      const muted = await invoke<boolean>("meeting").catch(() => true);
      checking = false;
      if (!disposed && muted && playback.current === playing) silence();
    }, 1500);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [prefs.meeting, prefs.focus]);
  function silence() {
    setSound(false);
    setCaption(null);
    clearReference();
    voiceId.current++;
    if (playback.current) {
      playback.current.pause();
      URL.revokeObjectURL(playback.current.src);
      playback.current = null;
    }
  }
  async function speak(
    text: string,
    localRead: boolean,
    finished?: () => void,
    originalText = text,
    prepared = pronunciation(text, prefs.voice.pronounce),
    offset = 0,
  ) {
    const chunk = speechChunk(offset ? text : prepared.spoken);
    text = chunk.text;
    if (!offset) silence();
    const ticket = voiceId.current;
    if (
      prefs.focus > Date.now() ||
      (prefs.meeting && (await invoke<boolean>("meeting").catch(() => true)))
    )
      return;
    const started = performance.now();
    if (!text) return;
    try {
      if (prefs.voice.delay && !offset)
        await new Promise((resolve) => setTimeout(resolve, prefs.voice.delay));
      if (voiceId.current !== ticket) return;
      const localVoice = localRead || !prefs.speaker.startsWith("api/");
      const packet = localVoice
        ? await invoke<{ audio: string; cues: [number, number][] }>(
            "timed_voice",
            {
              text,
              voice:
                localRead && prefs.speaker.startsWith("api/")
                  ? ""
                  : prefs.speaker,
            },
          ).catch(() => null)
        : null;
      const data =
        packet?.audio ??
        (await narrate(text, localRead ? { ...prefs, speaker: "" } : prefs));

      const accent = new Set(
        prefs.voice.emphasis
          .split(/[,;\s]+/u)
          .filter(Boolean)
          .map(words),
      );
      if (voiceId.current !== ticket) return;
      if (
        prefs.meeting &&
        performance.now() - started > 1000 &&
        (await invoke<boolean>("meeting").catch(() => true))
      )
        return;
      if (voiceId.current !== ticket) return;
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const cues = packet?.cues.length ? packet.cues : wavWordCues(bytes, text);
      const url = URL.createObjectURL(
        new Blob([bytes], {
          type: "audio/wav",
        }),
      );
      const player = new Audio(url);
      player.playbackRate = prefs.voice.pace;
      const tokens = text.split(/\s+/u);
      remainingVoice.current = [text, chunk.rest].join(" ").trim();
      let previous = -1;
      const follow = () => {
        if (voiceId.current !== ticket || player.ended) return;
        if (Number.isFinite(player.duration) && player.duration > 0) {
          const index = captionIndex(
            text,
            cues,
            player.currentTime,
            player.duration,
          );
          if (localRead)
            followReading(
              originalText,
              prepared.indices[index + offset] ?? index + offset,
            );
          if (index !== previous) {
            previous = index;
            remainingVoice.current = [...tokens.slice(index), chunk.rest]
              .join(" ")
              .trim();
            const emphasize = accent.has(words(tokens[index] || ""));
            player.playbackRate = prefs.voice.pace * (emphasize ? 0.82 : 1);
            player.volume = !accent.size || emphasize ? 1 : 0.78;
            setCaption({ tokens, index, exact: cues.length > 0 });
          }
        }
        requestAnimationFrame(follow);
      };
      playback.current = player;
      monitorOutput(player);
      player.onended = () => {
        if (voiceId.current === ticket) {
          URL.revokeObjectURL(player.src);
          remainingVoice.current = "";
          setSound(false);
          playback.current = null;
          setCaption(null);
          clearReference();
          if (chunk.rest)
            void speak(
              chunk.rest,
              localRead,
              finished,
              originalText,
              prepared,
              offset + chunk.text.split(/\s+/u).length,
            );
          else finished?.();
        }
      };
      await player.play();
      if (voiceId.current === ticket) {
        setTimes((old) =>
          old.length === 3 ? [...old, performance.now() - started] : old,
        );
        setSound(true);
        follow();
      }
    } catch {
      if (voiceId.current === ticket) {
        silence();
        setSpeaker(false);
        failState(true);
        setShow(true);
        setNotice("Seslendirilemedi. " + text);
      }
    }
  }
  useEffect(() => {
    if (caption)
      document
        .querySelector(".answer mark")
        ?.scrollIntoView({ block: "nearest" });
  }, [caption]);
  const model = mode === "image" || mode === "text" ? visionModel : taskModel;
  useEffect(() => {
    void invoke<string>("shortcut_ready")
      .then(setHotkey)
      .catch(() => {});
    return () => {
      forgetVoice();
      generation.current++;
      stop.current?.();
      silence();
      void invoke("voice_session", { enabled: false });
    };
  }, []);
  useEffect(() => {
    if (error) setShow(true);
  }, [error]);
  useEffect(() => {
    const mode = question
      ? "reply"
      : compact
        ? "mini"
        : visible
          ? "reply"
          : "bar";
    if (mode === lastVisible.current) return;
    lastVisible.current = mode;
    void invoke("layout", { mode })
      .then(() => {
        if (
          mode === "bar" &&
          document.hasFocus() &&
          lastVisible.current === "bar"
        )
          document.querySelector<HTMLInputElement>(".voiceBody input")?.focus();
      })
      .catch(() => {
        question?.finish(false);
        setNotice(ui("Pencere boyutu değiştirilemedi."));
        failState(true);
      });
  }, [visible, compact, question]);
  const modelTurn = useRef(0),
    turnId = useRef(0);
  function interruptTurn() {
    if (playback.current && remainingVoice.current) {
      clearTimeout(voiceExpiry.current);
      pausedVoice.current = remainingVoice.current;
      voiceExpiry.current = window.setTimeout(forgetVoice, 90000);
    }
    window.dispatchEvent(new Event("talon-stop-review"));
    void journal.pause();
    activeTask.current = false;
    clearInk();
    ++turnId.current;
    silence();
    {
      modelTurn.current = 0;
      void invoke("stop").catch(() => {});
    }
    void invoke("cancel_transfer").catch(() => {});
    setNotice(
      pausedVoice.current
        ? ui("Ses duraklatıldı. “Okumaya devam et” diyebilirsin.")
        : ui("Yanıt kesildi. Kalan adımları görev geçmişinden incele."),
    );
    setShow(true);
  }
  useEffect(() => {
    if (!prefs.browser) void invoke("cancel_transfer").catch(() => {});
  }, [prefs.browser]);
  function cancel() {
    forgetVoice();
    window.dispatchEvent(new Event("talon-stop-review"));
    void journal.cancel();
    activeTask.current = false;
    clearInk();
    setAudioPanel(false);
    ++turnId.current;
    modelTurn.current = 0;
    void invoke("cancel_transfer").catch(() => {});
    activateLive.current = false;
    revision.current++;
    setPreview("");
    setStable("");
    draftPlan.current = undefined;
    previousPreview.current = "";
    setLoss("");
    draftRef.current = "";
    generation.current++;
    pending.current = [];
    stop.current?.();
    stop.current = null;
    silence();
    void invoke("stop").catch(() => {
      failState(true);
      setNotice(ui("Durdurma doğrulanamadı."));
      setShow(true);
    });
    setPhase("idle");
    setLive(false);
    toggleJobs(false);
    setShow(false);
    configure(false);
    void invoke("voice_session", { enabled: false });
  }
  useEffect(() => {
    if (mode === "off") {
      clearFrame();
      clearInk();
    }
    return () => clearFrame();
  }, [mode]);
  async function submit(
    value: string,
    voice = false,
    prepared?: ReturnType<typeof prepareCommand>,
  ) {
    if (
      (activeTask.current || journal.hasActive()) &&
      /^(duraklat|dur|iptal et)$/u.test(normalize(value))
    ) {
      interruptTurn();
      return;
    }
    if (activeTask.current || journal.hasActive()) {
      journal.queue(value);
      toggleJobs(true);
      return;
    }
    const token = generation.current;
    const turn = ++turnId.current;
    const validTurn = () =>
      token === generation.current && turn === turnId.current;
    function correct() {
      if (!validTurn()) return;
      cancel();
      fold(false);
      setDraft(text);
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>(".voiceBody input")?.focus(),
      );
    }
    const text = revised(value.trim()),
      s = normalize(text);
    if (!text || !s) return;
    clearInk();
    failState(false);
    setAudioPanel(false);
    if (/^(?:okumaya |seslendirmeye )?devam et$/u.test(s)) {
      setDraft("");
      continueVoice();
      return;
    }
    if (s === "duraklat" || s === "dur") {
      setDraft("");
      interruptTurn();
      return;
    }
    forgetVoice();
    const panel = brainDestination(value);
    if (panel) {
      cancel();
      expand(panel);
      return;
    }
    if (["iş yükü", "görevleri göster", "kuyruğu göster"].includes(s)) {
      toggleJobs(true);
      return;
    }
    if (["belgeyi durdur", "incelemeyi durdur"].includes(s)) {
      await cancelDocument();
      return;
    }
    toggleJobs(false);
    if (voice && /^(dinlemeyi durdur|mikrofonu kapat)$/.test(s)) {
      cancel();
      return;
    }
    try {
      const written = literal(value.trim());
      if (written !== undefined) {
        if (
          await askDock(
            ui(
              "Metni seçili boş alana yazmak için hedefi doğrula? İptal edersen taslakta kalır.",
            ),
          )
        ) {
          const { writeDictation } = await import("./desktopVoice");
          if (!validTurn()) return;
          const outcome = await writeDictation(written);
          if (!validTurn()) return;
          if (outcome === "Metin yazıldı ve doğrulandı.") {
            setNotice(outcome);
            setShow(true);
            return;
          }
        }
        setDraft(written);
        draftRef.current = written;
        setNotice(written);
        setShow(true);
        return;
      }
    } catch (e) {
      setNotice(String(e));
      setShow(true);
      return;
    }
    if (value.trim() !== text && forbidden(value)) {
      setNotice(ui("Olumsuz ifade algılandı. İşlem yapılmadı."));
      setShow(true);
      return;
    }
    if (voice) {
      const choice = words(text);
      const say = (value: string) => {
        setHeard(text);
        setNotice(value);
        setShow(true);
        configure(false);
      };
      if (choice === "kontroller") {
        say(
          ui(
            "“Seç” ve numarayı söyle. 1 Yanıt · 2 Ekran ayarları · 3 Sesli yanıt · 4 Dinlemeyi durdur · 5 Tam arayüz · 6 Paylaşımı kapat · 7 Yerel OCR · 8 Talon’u kapat · 9 Tema · 10 Gönder · 11 Gizle · 12–16 Sola, sağa, yukarı, aşağı, ortaya taşı · 17 Metin · 18 Görüntü · 19 Sıradaki komutları iptal et · 20 Dikteyi temizle · 21 Sürekli dinleme",
          ),
        );
        return;
      }
      const number = choice.match(/^seç (.+)$/u)?.[1];
      if (number) {
        const n = [
          "",
          "bir",
          "iki",
          "üç",
          "dört",
          "beş",
          "alti",
          "yedi",
          "sekiz",
          "dokuz",
          "on",
          "on bir",
          "on iki",
          "on üç",
          "on dört",
          "on beş",
          "on alti",
          "on yedi",
          "on sekiz",
          "on dokuz",
          "yirmi",
          "yirmi bir",
        ].indexOf(number);
        const pick = n > 0 ? n : Number(number);
        if (pick >= 12 && pick <= 16 && Number.isInteger(pick)) {
          await invoke("move_dock", {
            direction: ["left", "right", "top", "bottom", "center"][pick - 12],
          }).catch(() => say(ui("Çubuk taşınamadı.")));
          return;
        }
        switch (pick) {
          case 10:
            if (!draftRef.current.trim()) {
              say(ui("Taslak boş."));
              return;
            }
            const ready = draftRef.current;
            draftRef.current = "";
            await submit(ready, true);
            return;
          case 11:
            configure(false);
            setShow(false);
            return;
          case 17:
          case 18:
            if (!visionModel || !prefs.captureEnabled)
              say(ui("Önce ekran izni ver ve model bağla."));
            else if (
              await askDock(
                ui(
                  "Ekran içeriğini seçilen modelle paylaşmaya izin veriyor musun?",
                ),
              )
            ) {
              setMode(pick === 17 ? "text" : "image");
              say(ui("Ekran paylaşımı açıldı."));
            }
            return;
          case 19:
            silence();
            pending.current = [];
            say(ui("Bekleyen komutlar iptal edildi."));
            return;
          case 20:
            draftRef.current = "";
            setDraft("");
            say(ui("Taslak temizlendi."));
            return;
          case 1:
            configure(false);
            setShow(!show);
            return;
          case 2:
            if (prefs.captureEnabled) {
              configure(true);
              setShow(false);
            } else say(ui("Ekran izni kapalı."));
            return;
          case 3:
            silence();
            setSpeaker(!speaker);
            say(speaker ? ui("Sesli yanıt kapalı") : ui("Sesli yanıt açık"));
            return;
          case 4:
            cancel();
            return;
          case 5:
            cancel();
            expand();
            return;
          case 6:
            setMode("off");
            say(ui("Paylaşım kapalı"));
            return;
          case 7:
            if (prefs.captureEnabled) {
              setMode("local");
              say(ui("Yerel OCR"));
            } else say(ui("Ekran izni kapalı."));
            return;
          case 9:
            cycle();
            return;
          case 21:
            if (!live) {
              activateLive.current = await askDock(
                ui("Mikrofonu sürekli dinlemeye açmak istiyor musun?"),
              );
            } else say(ui("Sürekli dinleme açık."));
            return;
          case 8:
            if (await askDock(ui("Talon kapatılsın mı?"))) {
              cancel();
              void invoke("quit_bar");
            }
            return;
        }
      }
      if (
        needsVoiceConfirmation(text) &&
        !forbidden(text) &&
        !(await askDock("Duyulan işlemi doğrula\n" + text, correct))
      ) {
        if (validTurn()) say(ui("İşlem iptal edildi."));
        return;
      }
      if (
        /\d/u.test(spokenNumbers(text)) &&
        !(await askDock(
          "Sayıları doğrula\n\n" +
            readableNumbers(spokenNumbers(text)) +
            (spokenNumbers(text) !== text
              ? "\n\nDuyulan ifade · " + text
              : "") +
            "\n\nKomut uygulansın mı?",
          correct,
        ))
      ) {
        if (validTurn()) say(ui("Komut iptal edildi."));
        return;
      }
    }
    if (!validTurn()) return;
    setNotice("");
    clear();
    configure(false);
    setHeard(voice ? text : "");
    setDraft("");
    silence();
    let result = "",
      reading = false;
    const beforeVoice = voiceId.current;
    const stream = { prefix: "", remaining: "", finished: false, id: -1 };
    function playRest() {
      if (
        stream.finished &&
        stream.remaining &&
        stream.id === voiceId.current &&
        validTurn()
      ) {
        const remainder = stream.remaining;
        stream.remaining = "";
        void speak(remainder, false);
      }
    }
    const job = journal.start(text);
    if (!job) {
      toggleJobs(true);
      return;
    }
    activeTask.current = true;
    const deadline = window.setTimeout(() => {
      if (!validTurn()) return;
      interruptTurn();
      failState(true);
      setNotice(
        ui(
          "Görev zaman aşımına uğradı. Son adım uygulanmış olabilir. Geçmişten kontrol et.",
        ),
      );
      setShow(true);
    }, 180000);
    const started = performance.now();
    try {
      const sequence =
        (s === "bunu dün açtığım dosyanın yanına koy" ||
        s === "bunu dün kaydettiğim dosyanın yanına koy"
          ? await anchor("yesterday")
          : s === "bunu referansın yanına koy"
            ? await anchor("plan")
            : null) ??
        (await pointerCommand(s)) ??
        (await demoCommand(s)) ??
        (await guided(
          (prefs.operation === "preview" || prefs.operation === "guide") &&
            !s.endsWith(" nerede") &&
            !screenQuestion(s)
            ? "çalıştırmadan göster " + value
            : value,
          prefs.browser,
          () => validTurn(),
          voice && speaker
            ? async (reason) => {
                await speak(reason, true);
                const player = playback.current;
                if (!player || player.ended || player.paused) return;
                await new Promise<void>((resolve) => {
                  const events = ["ended", "error", "pause"];
                  const finish = () => {
                    clearTimeout(timer);
                    for (const event of events)
                      player.removeEventListener(event, finish);
                    resolve();
                  };
                  const timer = setTimeout(() => {
                    if (playback.current === player) silence();
                    finish();
                  }, 30000);
                  for (const event of events)
                    player.addEventListener(event, finish);
                });
              }
            : undefined,
          job.checkpoint,
        ));
      const desk =
        sequence ??
        (await (
          await import("./desktopVoice")
        ).desktopVoice(text, async (id, row) => {
          if (
            !validTurn() ||
            !(await askDock(
              "Yeni satırda etkinleştirilsin mi? " +
                row.name +
                " · " +
                row.details,
            ))
          )
            return "İptal edildi.";
          const { desk } = await import("./desktopVoice");
          if (!validTurn()) return "Durduruldu.";
          return (
            await guardRepeat(
              "Etkinleştir",
              [id, row.id],
              () => desk("invoke", id, row.id),
              (r) => r.note.includes("belirsiz"),
            )
          ).note;
        }));
      if (!validTurn()) return;
      const link = s.match(/^(.{1,96}) (?:bağlantısına|linkine) tıkla$/u);
      const button = s.match(/^(.{1,96}) (?:düğmesine|butonuna) tıkla$/u);
      const { command, navigation: nav } = finishCommand(text, prepared) ?? {
        command: "",
        navigation: "",
      };
      if ((button || link || nav) && !prefs.browser)
        throw "Tarayıcı izni kapalı.";
      if (desk !== null) result = desk;
      else if (button) {
        if (
          !(await askDock(
            "Chrome düğmesini etkinleştir · " +
              button[1] +
              "\nBu işlem geri alınamayabilir. Devam edilsin mi?",
          ))
        )
          throw "İptal edildi.";
        if (!validTurn()) return;
        await navigation("button", button[1]);
        result = "Chrome · " + button[1];
      } else if (link) {
        await navigation("click", link[1]);
        result = "Chrome · " + link[1];
      } else if (nav) {
        await navigation(nav);
        result = "Chrome · " + s;
      } else if (
        screenQuestion(s) &&
        (!model || mode === "local" || mode === "off")
      ) {
        if (mode === "off")
          throw prefs.captureEnabled
            ? "Ekran paylaşımı kapalı. Monitör simgesinden Yerel OCR seç."
            : "Ekran izni kapalı. Ayarlardan izin ver.";
        reading = true;
        result = (await capture(false, prefs, true)) || "Metin bulunamadı.";
      } else if (
        command === "Not Defteri’ni aç" ||
        command === "Hesap makinesini aç"
      ) {
        await invoke("launch", {
          tool: command.startsWith("Not") ? "notepad" : "calc",
        });
        noteStep(command.startsWith("Not") ? "notepad" : "calc");
        result = "Uygulama başlatma isteği Windows’a iletildi.";
      } else if (!command && (await invoke<boolean>("try_alias", { text }))) {
        result = "Uygulama başlatıldı.";
      } else if (!model) {
        if (command) result = (await send(command)) || "";
        else
          throw "Model bağlı değil. “Aşağı kaydır”, “geri git”, “yeni sekme aç”, “ekranı oku” veya “sistem bilgilerini göster” diyebilirsin. Diğer sorular için model bağla.";
      } else {
        const follow =
          (mode === "text" || mode === "image") &&
          /^(?:daha kısa anlat|kısalt|son yanıtı özetle|tekrar açıkla|daha detaylı anlat|biraz daha açıkla)$/u.test(
            s,
          );
        const context = follow
          ? undefined
          : await (async () => {
              try {
                if (mode === "image")
                  return { image: await capture(true, prefs) };
                if (mode === "text")
                  return { ocr: await capture(false, prefs) };
                return undefined;
              } finally {
                if ((mode === "image" || mode === "text") && prefs.screen.once)
                  setMode("off");
              }
            })();
        if (!validTurn()) return;

        const speechTicket = voice && speaker ? crypto.randomUUID() : undefined;
        const sentence = (event: Event) => {
          const detail = (event as CustomEvent).detail;
          if (
            !speechTicket ||
            detail?.ticket !== speechTicket ||
            typeof detail.sentence !== "string" ||
            stream.prefix ||
            !validTurn() ||
            beforeVoice !== voiceId.current
          )
            return;
          stream.prefix = detail.sentence;
          setNotice(stream.prefix);
          setShow(true);
          setTimes((old) => [...old.slice(0, 2), performance.now() - started]);
          void speak(stream.prefix, false, () => {
            stream.finished = true;
            playRest();
          });
          stream.id = voiceId.current;
        };
        if (speechTicket) window.addEventListener("talon-sentence", sentence);
        try {
          modelTurn.current = turn;
          result =
            (await send(text, context, speechTicket, validTurn, follow)) || "";
        } finally {
          if (modelTurn.current === turn) modelTurn.current = 0;
          window.removeEventListener("talon-sentence", sentence);
        }
      }
      if (!validTurn()) return;
      if (!result) {
        void job.pause();
        failState(true);
        setNotice(
          ui("Yanıt alınamadı. Modeli ve bağlantı ayarlarını denetle."),
        );
        setShow(true);
        return;
      }
      void job.done(result);
      setNotice(result);
      setShow(true);
      if (stream.prefix) {
        if (!result.startsWith(stream.prefix)) {
          if (stream.id === voiceId.current) silence();
          return;
        }
        stream.remaining = result.slice(stream.prefix.length).trim();
        playRest();
        return;
      }
      if (voice)
        setTimes((old) => [...old.slice(0, 2), performance.now() - started]);
      else setTimes([]);
      if (voice && speaker && result && beforeVoice === voiceId.current)
        void speak(result, reading);
    } catch (e) {
      if (validTurn()) {
        if (e instanceof DisplayedMark) {
          void job.done(e.message);
          setNotice(e.message);
          setShow(true);
          return;
        }
        failState(true);
        setNotice(typeof e === "string" ? e : ui("İşlem gerçekleştirilemedi."));
        setShow(true);
      }
    } finally {
      clearTimeout(deadline);
      if (validTurn()) activeTask.current = false;
      void job.pause();
    }
  }
  const latest = useRef(submit);
  useEffect(() => {
    latest.current = submit;
  });
  async function drain(token: number) {
    if (running.current) return;
    running.current = true;
    try {
      while (pending.current.length && generation.current === token) {
        const { audio, quiet, ended, wake, plan } = pending.current.shift()!;
        setPhase("processing");
        try {
          await previewJob.current;
          if (token !== generation.current) return;
          const started = performance.now();
          let raw = "";
          if (wake) {
            const localText = await invoke<string>("transcribe", { audio });
            if (token !== generation.current) return;
            raw = afterWake(localText, wake);
            if (!raw) continue;
          } else if (
            !speech &&
            prefs.voice.bilingual &&
            prefs.voice.mode !== "command"
          )
            raw = await invoke<string>("transcribe", { audio, auto: true });
          else raw = await recognize(audio);
          if (token !== generation.current) return;
          setTimes([quiet + started - ended, performance.now() - started]);
          const input = words(raw),
            profile = { ...prefs.voice, dictionary: learned.current };
          const pair = profile.learn
            ? learnedPair(profile.dictionary, raw)
            : null;
          if (
            pair &&
            (await askDock(
              "“" + pair.from + "” duyulduğunda “" + pair.to + "” yazılsın mı?",
            ))
          ) {
            await learn(pair.dictionary);
            learned.current = pair.dictionary;
            if (token !== generation.current) return;
          }
          const exact = literal(raw);
          if (exact !== undefined) {
            draftRef.current = (draftRef.current + " " + exact)
              .trim()
              .slice(0, 6000);
            setDraft(draftRef.current);
            setNotice(draftRef.current);
            setShow(true);
            continue;
          }
          let text = rewrite(raw, profile);
          if (input === "dikteyi alana yaz" || input === "taslağı alana yaz") {
            const draft = draftRef.current;
            const { writeDictation } = await import("./desktopVoice");
            if (token !== generation.current) return;
            const result = await writeDictation(draft);
            if (token !== generation.current) return;
            setNotice(result);
            setShow(true);
            if (
              result === "Metin yazıldı ve doğrulandı." &&
              draftRef.current === draft
            ) {
              draftRef.current = "";
              setDraft("");
            }
            continue;
          }
          if (input === "dikteyi gönder") {
            text = draftRef.current;
            draftRef.current = "";
            setDraft("");
          } else if (
            !/^(kontroller|seç .+|dinlemeyi durdur|mikrofonu kapat)$/u.test(
              input,
            ) &&
            (profile.mode !== "command" ||
              correction(draftRef.current, raw) !== null)
          ) {
            draftRef.current = dictate(draftRef.current, raw, profile);
            setDraft(draftRef.current);
            setHeard("Dikte");
            setNotice(draftRef.current || ui("Taslak boş."));
            setShow(true);
            continue;
          }
          if (
            input !== "dikteyi gönder" &&
            raw.trim() !== text.trim() &&
            forbidden(raw)
          ) {
            setNotice(ui("Olumsuz ifade değiştirilemez. Komutu tekrar söyle."));
            setShow(true);
            continue;
          }
          await latest.current(text, true, plan);
        } catch (e) {
          if (token === generation.current) {
            failState(true);
            setNotice(typeof e === "string" ? e : ui("Tekrar deneyin."));
            setShow(true);
          }
        }
      }
    } finally {
      running.current = false;
      if (token === generation.current) setPhase("idle");
      if (pending.current.length) void drain(generation.current);
    }
  }
  async function begin(continuous: boolean) {
    if (locked || live) return;
    if (
      speech &&
      (!continuous || !prefs.voice.wake) &&
      !(await askDock(
        "Mikrofon sesi → " +
          speech +
          "\n" +
          (continuous
            ? "Dinlemeyi durdurana kadar her konuşma bölümü gönderilir."
            : "Bu kayıt çözümlenmek üzere gönderilir.") +
          "\nDevam edilsin mi?",
      ))
    )
      return;
    const token = ++generation.current;
    const valid = () => token === generation.current;
    failState(false);
    setAudioPanel(false);
    const fail = (reason?: unknown) => {
      if (valid()) {
        cancel();
        failState(true);
        setNotice(
          reason instanceof DOMException && reason.name === "NotAllowedError"
            ? ui(
                "Mikrofon izni reddedildi. Windows gizlilik ayarlarını denetle.",
              )
            : "Bölüm " +
                (segmentNumber.current + 1) +
                " alınamadı. Mikrofon bağlantısını ve izinlerini kontrol et.",
        );
        setShow(true);
      }
    };
    const meter = (p: number) => {
      if (valid()) level.current?.style.setProperty("--volume", String(p));
    };
    const dropped = () => {
      if (valid())
        setLoss(
          "Bölüm " +
            ++segmentNumber.current +
            " · " +
            new Date().toLocaleTimeString("tr-TR") +
            " eksik",
        );
    };
    const segment = (wav: string, quiet = 0) => {
      if (!valid()) return;
      if (pending.current.length >= 2) {
        dropped();
        return;
      }
      segmentNumber.current++;
      pending.current.push({
        audio: wav,
        plan: draftPlan.current,
        quiet,
        ended: performance.now(),
        wake: continuous ? prefs.voice.wake : "",
      });
      void drain(token);
    };
    const partial = (audio: string) => {
      if (!valid()) return;
      if (!audio) {
        revision.current++;
        draftPlan.current = undefined;
        previousPreview.current = "";
        setStable("");
        setPreview("");
        return;
      }
      if (previewJob.current || running.current) return;
      const seq = revision.current;
      previewJob.current = invoke<string>("transcribe", {
        audio,
        preview: true,
      })
        .then((value) => {
          if (valid() && seq === revision.current) {
            const text = prefs.voice.wake
              ? afterWake(value, prefs.voice.wake)
              : value;
            const part = splitPartial(previousPreview.current, text);
            draftPlan.current = prepareCommand(text);
            previousPreview.current = text;
            setStable(part.stable);
            setPreview(part.pending);
          }
        })
        .catch(() => {
          if (valid())
            setLoss(ui("Ara döküm alınamadı. Son kayıt bekleniyor."));
        })
        .finally(() => {
          previewJob.current = null;
        });
    };
    segmentNumber.current = 0;
    setLoss("");
    setTimes([]);
    draftRef.current = draft;
    silence();
    clear();
    setShow(false);
    configure(false);
    setHeard("");
    setNotice("");
    setPhase("permission");
    if (!speech || (continuous && (prefs.voice.partial || prefs.voice.wake)))
      void invoke("voice_session", { enabled: true });
    try {
      const end = continuous
        ? await listen({
            meter,
            segment,
            lost: fail,
            playing: () =>
              !!playback.current ||
              (prefs.voice.interrupt &&
                (activeTask.current || modelTurn.current !== 0)),
            audioGraph: (ctx) => {
              listenContext.current = ctx;
            },
            echo: (frame) => {
              const samples = echo.current?.samples;
              return !!samples && matchesEcho(frame, samples, samples.length);
            },
            interrupt: interruptTurn,
            options: prefs.voice,
            preview: partial,
            dropped,
          })
        : await record(
            segment,
            fail,
            meter,
            prefs.voice[prefs.voice.profile].device,
          );
      if (!valid()) {
        end();
        return;
      }
      stop.current = end;
      setLive(continuous);
      setPhase(continuous ? "idle" : "recording");
    } catch (e) {
      fail(e);
    }
  }
  useEffect(() => {
    if (!live && !locked && activateLive.current) {
      activateLive.current = false;
      void begin(true);
    }
  });
  function toggle() {
    if (
      live ||
      busy ||
      journal.active ||
      sound ||
      phase === "processing" ||
      phase === "permission"
    ) {
      cancel();
      return;
    }
    if (phase === "recording") {
      setPhase("processing");
      stop.current?.();
      return;
    }
    void begin(false);
  }
  useEffect(() => {
    function hot() {
      if (document.querySelector(".dockApproval")) return;
      toggle();
    }
    function key(e: KeyboardEvent) {
      if (document.querySelector(".dockApproval")) return;
      if (e.key === "Escape") {
        if (locked || live || sound || visible) cancel();
        else collapse();
      }
      if (
        e.ctrlKey &&
        e.key === "Enter" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        if (compact) fold(false);
        else collapse();
      }
    }
    function lock() {
      cancel();
      setMode("off");
      setHeard("");
      setDraft("");
      setNotice("");
    }
    window.addEventListener("talon-lock", lock);
    window.addEventListener("talon-mic", hot);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("talon-lock", lock);
      window.removeEventListener("talon-mic", hot);
      window.removeEventListener("keydown", key);
    };
  });
  const action = live
    ? "Dinlemeyi durdur"
    : busy || journal.active || sound
      ? "Durdur"
      : phase === "recording"
        ? "Kaydı bitir"
        : phase === "idle"
          ? "Sesli komut"
          : "İptal";
  const demo = useDemo();
  const documentJob = useDocumentTask();
  const state = sound
    ? "Konuşuyor"
    : journal.active
      ? "İşleniyor · " + journal.active.text
      : busy
        ? "Yanıt bekleniyor"
        : phase === "permission"
          ? "Mikrofon açılıyor…"
          : phase === "processing"
            ? "Ses çözümleniyor…"
            : live
              ? "Sürekli dinliyor"
              : "Dinliyorum…";
  const status = sound
    ? "Konuşuyor"
    : busy || journal.active || phase === "processing"
      ? "İşleniyor"
      : phase === "permission"
        ? "İzin bekleniyor"
        : live || phase === "recording"
          ? "Dinleniyor"
          : failure || error
            ? "Hata"
            : content && show
              ? "Yanıt hazır"
              : journal.queued
                ? journal.queued + " sırada"
                : "Hazır";
  const moving = !!(sound || locked || live);
  const modes: [Mode, string][] = [
    ["off", "Kapalı"],
    ["local", "Yerel OCR"],
    ["text", "Metni paylaş"],
    ["image", "Görüntüyü paylaş"],
  ];
  return (
    <div
      className="floating"
      data-mini={compact}
      data-state={status}
      data-sharing={mode === "text" || mode === "image"}
    >
      {question && <DockApproval question={question} />}
      {visible && (
        <section className="answer" aria-live="polite">
          <div>
            <AudioLines />
            <strong>
              {audioPanel
                ? ui("Mikrofon")
                : jobs
                  ? ui("İş yükü")
                  : settings
                    ? ui("Ekran erişimi")
                    : model || ui("Talon")}
            </strong>
            <button
              aria-label={ui("Yanıtı gizle")}
              onClick={() => {
                setAudioPanel(false);
                toggleJobs(false);
                setShow(false);
                configure(false);
              }}
            >
              <ChevronDown />
            </button>
          </div>
          {audioPanel ? (
            <article>
              <label>
                {ui("Giriş cihazı")}{" "}
                <select
                  aria-label={ui("Giriş cihazı")}
                  value={prefs.voice[prefs.voice.profile].device}
                  onChange={(e) => {
                    void chooseMic(e.target.value).catch(() => {
                      setAudioPanel(false);
                      failState(true);
                      setNotice(ui("Mikrofon kaydedilemedi."));
                      setShow(true);
                    });
                  }}
                >
                  <option value="">{ui("Windows varsayılanı")}</option>
                  {devices.map((d, i) => (
                    <option value={d.deviceId} key={d.deviceId}>
                      {d.label || "Mikrofon " + (i + 1)}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                {!devices.length &&
                  ui("Cihaz adları için önce mikrofon izni ver. ")}
                {ui("Ses →")}{" "}
                {prefs.voice.wake
                  ? ui("Cihazda uyandırma")
                  : speech || ui("Cihazda çözümleme")}{" "}
                {ui("· Komut →")} {taskModel || ui("Yerel")}{" "}
                {ui("· Yanıt sesi →")} {speakerProfile || ui("Cihazda")}{" "}
                {ui("· Ekran →")}{" "}
                {mode === "off"
                  ? ui("Kapalı")
                  : mode === "local"
                    ? ui("Yerel OCR")
                    : visionModel}
              </p>
            </article>
          ) : jobs ? (
            <article>
              {pausedVoice.current && (
                <button className="jobAction" onClick={continueVoice}>
                  {ui("Cihazda okumaya devam et")}{" "}
                </button>
              )}
              <JobJournal
                journal={journal}
                draft={draft}
                onDraft={(value) => {
                  setDraft(value);
                  toggleJobs(false);
                }}
              />
              {work.map((a) => (
                <div key={a.key}>
                  {a.title} · {a.reason}{" "}
                  {a.cancel && (
                    <button className="jobAction" onClick={a.cancel}>
                      {a.title === "Model yanıtı" || a.title === "Ses çözümleme"
                        ? ui("Model ve sesi durdur")
                        : ui("Durdur")}
                    </button>
                  )}
                </div>
              ))}
              {documentJob && (
                <div>
                  {documentJob.title} ·{" "}
                  {documentJob.stopping
                    ? ui("Durduruluyor")
                    : documentJob.reason}{" "}
                  {documentJob.cancelable && (
                    <button
                      className="jobAction"
                      disabled={documentJob.stopping}
                      onClick={() => void cancelDocument()}
                    >
                      {ui("İncelemeyi durdur")}{" "}
                    </button>
                  )}
                </div>
              )}
              {guard.model && (
                <div>
                  {guard.model} · {guard.message}{" "}
                  <button
                    className="jobAction"
                    disabled={guard.busy}
                    onClick={() => void releaseModel(guard.model)}
                  >
                    {ui("İzlemeyi sonlandır ve modeli çıkar")}{" "}
                  </button>
                </div>
              )}
              {pending.current.length > 0 && (
                <div>
                  {ui("Ses işleniyor ·")} {pending.current.length}{" "}
                  {ui("bölüm sırada")}{" "}
                  <button
                    className="jobAction"
                    onClick={() => {
                      pending.current = [];
                      setLoss(ui("Bekleyen bölümler iptal edildi."));
                    }}
                  >
                    {ui("Sırayı temizle")}{" "}
                  </button>
                </div>
              )}
              {!work.length &&
                !documentJob &&
                !guard.model &&
                !pending.current.length &&
                ui("Bekleyen işlem yok.")}
            </article>
          ) : settings ? (
            <>
              <p>
                {prefs.screen.source.startsWith("w:")
                  ? ui("Sabit pencere")
                  : prefs.screen.source
                    ? ui("Sabit monitör")
                    : ui("Etkin monitör")}{" "}
                ·{" "}
                {prefs.screen.once
                  ? ui("Tek paylaşım")
                  : ui("Sürekli paylaşım")}
                . {ui("Yerel OCR cihazda kalır. Paylaşım hedefi ·")}{" "}
                {visionModel || ui("Model seçilmedi")}.
              </p>
              <div className="modes">
                {modes.map(([key, label]) => (
                  <button
                    key={key}
                    disabled={
                      (!visionModel && (key === "image" || key === "text")) ||
                      locked
                    }
                    aria-pressed={mode === key}
                    onClick={() => {
                      setMode(key);
                      configure(false);
                      setShow(false);
                    }}
                  >
                    {ui(label)}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <article>
              {heard && <b>{heard}</b>}
              {caption ? (
                <span
                  title={
                    caption.exact
                      ? ui("Windows kelime sınırları")
                      : ui("Yaklaşık kelime zamanlaması")
                  }
                >
                  {caption.tokens.map((t, i) => (
                    <span key={i}>
                      {caption.index === i ? <mark>{t}</mark> : t}{" "}
                    </span>
                  ))}
                </span>
              ) : (
                content
              )}
              {prefs.voice.timing && times.length > 0 && (
                <span className="voiceTiming">
                  {times
                    .map(
                      (ms, i) =>
                        [
                          "Duraklama ve sıra",
                          "Döküm",
                          "Model / işlem",
                          "Ses hazırlığı",
                        ][i] +
                        " " +
                        Math.round(ms) +
                        " ms",
                    )
                    .join(" · ")}
                </span>
              )}
            </article>
          )}
        </section>
      )}
      <div
        className={"capsule " + (busy ? "busy" : live ? "recording" : phase)}
      >
        <button
          className="grip"
          title={ui("Taşımak için sürükle")}
          aria-label={ui("Çubuğu taşı")}
          onKeyDown={(e) => {
            if (
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                e.key,
              )
            ) {
              e.preventDefault();
              void invoke("move_dock", {
                direction:
                  e.key === "ArrowUp"
                    ? "top"
                    : e.key === "ArrowDown"
                      ? "bottom"
                      : e.key.slice(5).toLowerCase(),
              }).catch(() => setNotice(ui("Taşıma yapılamadı.")));
            }
          }}
          onMouseDown={(e) => {
            if (e.button === 0) void invoke("drag_bar");
          }}
        >
          <GripVertical />
        </button>
        <button
          className="talonToggle"
          aria-expanded={!compact}
          title={compact ? ui("Çubuğu aç") : ui("Çubuğu küçült")}
          aria-label={compact ? ui("Çubuğu aç") : ui("Çubuğu küçült")}
          onClick={() => (compact ? fold(false) : collapse())}
        >
          {moving && prefs.motion && !prefs.eco ? (
            <Orb
              active
              paused={false}
              mini
              activity={
                sound ? "speak" : status === "İşleniyor" ? "work" : "listen"
              }
            />
          ) : (
            <>
              <img className="nightMark" src={mark} alt={ui("")} />
              <img className="dayMark" src={darkMark} alt={ui("")} />
            </>
          )}
        </button>
        {compact ? (
          <>
            <button
              className="miniState"
              aria-label={ui("Komutları aç")}
              onClick={() => fold(false)}
            >
              <strong role="status">{ui(status)}</strong>
              <small>
                {preview ||
                  journal.active?.text ||
                  (live || phase === "recording"
                    ? speech || ui("Cihazda")
                    : mode === "text"
                      ? "Metin → " + visionModel
                      : mode === "image"
                        ? "Görüntü → " + visionModel
                        : content && show
                          ? ui("Yanıtı göster")
                          : ui("Talon"))}
              </small>
            </button>
            <button
              className="talk"
              aria-label={ui(action)}
              title={ui(action)}
              onClick={toggle}
            >
              {moving ? <Square /> : <Mic />}
            </button>
          </>
        ) : (
          <>
            <div className="voiceBody">
              {locked || live || sound ? (
                <div
                  role="status"
                  title={preview ? stable + " " + preview : ui(state)}
                >
                  {preview ? (
                    <>
                      <strong>
                        {stable.slice(-Math.max(1, 22 - preview.length))}
                      </strong>{" "}
                      <span style={{ color: "var(--mute)" }}>
                        {preview.slice(-22)}
                      </span>
                    </>
                  ) : (
                    state
                  )}
                </div>
              ) : (
                <input
                  aria-label={ui("Hızlı komut")}
                  maxLength={2000}
                  value={draft}
                  placeholder={ui("Talon’a sor…")}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.ctrlKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      if (!e.repeat) void submit(draft);
                    }
                  }}
                />
              )}
              <small title={[speech, hotkey].filter(Boolean).join(" · ")}>
                {prefs.operation !== "normal" && (
                  <span>{ui(modeLabels[prefs.operation])} · </span>
                )}
                {demo && (
                  <span>
                    {ui("Gösterim ·")} {demo.length}/16{" "}
                  </span>
                )}
                {(documentJob ||
                  guard.model ||
                  work.length > 0 ||
                  pending.current.length > 0) && (
                  <button
                    className="jobAction"
                    title={ui("İş yükü ve iptal seçenekleri")}
                    onClick={() => toggleJobs(!jobs)}
                  >
                    {ui("İşler ·")}{" "}
                    {work.length +
                      Number(!!documentJob) +
                      Number(!!guard.model) +
                      pending.current.length}
                  </button>
                )}
                {pending.current.length > 0 && (
                  <span>
                    {ui("Ses sırası ·")} {pending.current.length} ·{" "}
                  </span>
                )}
                {loss ||
                  (mode === "image"
                    ? ui("Ekran açık")
                    : mode === "text"
                      ? ui("Metin açık")
                      : mode === "local"
                        ? ui("Yerel OCR")
                        : model || ui("Yerel"))}{" "}
                ·{" "}
                {mode !== "off"
                  ? model || ui("Cihazda")
                  : focusLabel || speech || hotkey || ui("Mikrofon")}
              </small>
            </div>
            <button
              aria-label={ui("Görev geçmişi")}
              title={ui("Görev geçmişi")}
              onClick={() => {
                setAudioPanel(false);
                configure(false);
                toggleJobs(!jobs);
              }}
            >
              <ListTodo />
            </button>
            <button
              aria-label={ui("Mikrofon ayarları")}
              title={ui("Mikrofon ayarları")}
              disabled={moving}
              onClick={() =>
                audioPanel ? setAudioPanel(false) : void devicesList()
              }
            >
              <Settings2 />
            </button>
            <button
              className="signal"
              ref={level}
              aria-label={locked ? ui("Komutu iptal et") : ui("Yanıtı göster")}
              onClick={() => {
                if (locked) cancel();
                else {
                  configure(false);
                  setAudioPanel(false);
                  toggleJobs(false);
                  if (!content)
                    setNotice(
                      ui(
                        "Chrome’da aşağı kaydır, yeni sekme aç veya sonraki sekmeye geç. Sürekli dinlemek için sonsuzluk düğmesine bas.",
                      ),
                    );
                  setShow(!show);
                }
              }}
            >
              {Array.from({ length: 13 }, (_, i) => (
                <span
                  key={i}
                  style={{
                    animationDelay: i * -0.13 + "s",
                    height: 5 + Math.sin((i * Math.PI) / 12) * 19 + "px",
                  }}
                />
              ))}
            </button>
            <button
              aria-pressed={mode !== "off"}
              title={ui("Ekran erişimi")}
              aria-label={ui("Ekran erişimi")}
              disabled={locked}
              onClick={() => {
                setShow(false);
                toggleJobs(false);
                setAudioPanel(false);
                if (!prefs.captureEnabled) {
                  failState(true);
                  setNotice(
                    ui("Ekran izni kapalı. Ayarlardan ekran erişimini aç."),
                  );
                  setShow(true);
                  return;
                }
                configure(!settings);
              }}
            >
              <Monitor />
            </button>
            <button
              aria-pressed={speaker}
              title={"Sesli yanıt · " + (speakerProfile || "Cihazda")}
              aria-label={ui("Sesli yanıt")}
              onClick={async () => {
                if (
                  !speaker &&
                  speakerProfile &&
                  !(await askDock(
                    "Yanıt metinleri seslendirme için " +
                      speakerProfile +
                      " profiline gönderilsin mi? Yerel OCR cihazda kalır.",
                  ))
                )
                  return;
                forgetVoice();
                silence();
                setSpeaker(!speaker);
              }}
            >
              {speaker ? <Volume2 /> : <VolumeX />}
            </button>
            <button
              aria-pressed={live}
              disabled={!live && locked}
              aria-label={ui("Sürekli dinleme")}
              title={ui("Sürekli dinleme")}
              onClick={() => (live ? cancel() : void begin(true))}
            >
              <Loop />
            </button>
            {!moving && draft.trim() ? (
              <button
                className="talk"
                aria-label={ui("Gönder")}
                onClick={() => void submit(draft)}
              >
                <ArrowUp />
              </button>
            ) : (
              <button
                className="talk"
                aria-label={ui(action)}
                title={ui(action)}
                onClick={toggle}
              >
                {moving ? <Square /> : <Mic />}
              </button>
            )}
            <ThemeButton theme={prefs.theme} cycle={cycle} />
            <button
              title={ui("Tam arayüze geç")}
              aria-label={ui("Tam arayüze geç")}
              disabled={locked}
              onClick={() => {
                cancel();
                expand();
              }}
            >
              <Maximize2 />
            </button>
            <button
              aria-label={ui("Talon’u kapat")}
              title={ui("Talon’u kapat")}
              onClick={() => {
                cancel();
                void invoke("quit_bar");
              }}
            >
              <X />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
