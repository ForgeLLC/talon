import { ui } from "./locale";
import { useRef, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { record } from "./audio";
import {
  distance,
  sampleSchema,
  summarize,
  validateAudio,
  type Scored,
} from "./benchUtils";
export function AccentBench({
  device,
  disabled,
}: {
  device: string;
  disabled: boolean;
}) {
  const [accent, setAccent] = useState(""),
    [condition, setCondition] = useState("temiz"),
    [reference, setRef] = useState(""),
    [status, setStatus] = useState(""),
    [phase, change] = useState<"idle" | "record" | "busy">("idle"),
    [results, setResults] = useState<Scored[]>([]);
  const end = useRef<(() => void) | undefined>(undefined),
    epoch = useRef(0);
  useEffect(() => {
    function clear() {
      epoch.current++;
      end.current?.();
      end.current = undefined;
      change("idle");
      setStatus("");
      setRef("");
      setResults([]);
      setAccent("");
    }
    window.addEventListener("talon-lock", clear);
    return () => {
      window.removeEventListener("talon-lock", clear);
      clear();
    };
  }, []);
  const valid = sampleSchema.safeParse({
    file: "clip.wav",
    accent,
    condition,
    reference,
  });
  async function score(audio: string, id: number) {
    if (!valid.success || epoch.current !== id) return;
    change("busy");
    setStatus(ui("Cihazda çözümleniyor…"));
    const t = performance.now();
    let text = "",
      failed = false;
    try {
      text = await invoke<string>("transcribe", { audio });
    } catch {
      failed = true;
    }
    if (epoch.current !== id) return;
    const score = distance(reference, text);
    setResults((old) => [
      ...old,
      {
        ...score,
        accent: accent.trim(),
        condition,
        ms: Math.round(performance.now() - t),
        failed,
      },
    ]);
    setStatus(failed ? ui("Çözümlenemedi. Tüm kelimeler hata sayıldı.") : text);
    change("idle");
  }
  async function add(file?: File) {
    if (!valid.success) return;
    const id = ++epoch.current;
    setStatus("");
    function fail() {
      if (epoch.current === id) {
        change("idle");
        setStatus(ui("Mikrofon kaydı alınamadı."));
      }
    }
    try {
      if (file) {
        change("busy");
        if (file.size > 1440044)
          throw Error("45 saniyeden kısa bir kayıt seç.");
        const data = new Uint8Array(await file.arrayBuffer());
        validateAudio(data);
        let raw = "";
        for (let i = 0; i < data.length; i += 8192)
          raw += String.fromCharCode(...data.subarray(i, i + 8192));
        await score(btoa(raw), id);
      } else {
        change("record");
        const stop = await record(
          (audio) => void score(audio, id),
          fail,
          undefined,
          device,
        );
        if (epoch.current === id) end.current = stop;
        else stop();
      }
    } catch (e) {
      if (epoch.current === id) {
        change("idle");
        setStatus(
          file && e instanceof Error ? e.message : ui("Ses alınamadı."),
        );
      }
    }
  }
  return (
    <details>
      <summary>{ui("Aksan ve gürültü testi · Yalnızca cihazda")}</summary>
      <p>
        {ui(
          "Kendi kaydını veya kullanma iznin olan bir WAV dosyasını ölç. Aksanı konuşmacının beyanına göre yaz. Bu örnekler sağlayıcı karşılaştırmasına eklenmez.",
        )}{" "}
      </p>
      <fieldset
        className="grid gap-3"
        disabled={disabled || phase !== "idle" || results.length >= 100}
      >
        <label>
          {ui("Aksan etiketi")}{" "}
          <input
            value={accent}
            maxLength={64}
            onChange={(e) => setAccent(e.target.value)}
          />
        </label>
        <label>
          {ui("Ortam")}{" "}
          <select
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
          >
            {["temiz", "ofis", "sokak", "araç", "yankılı", "diğer"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          {ui("Beklenen komut")}{" "}
          <input
            value={reference}
            maxLength={400}
            onChange={(e) => setRef(e.target.value)}
          />
        </label>
        <button disabled={!valid.success} onClick={() => void add()}>
          {ui("Örneği kaydet ve ölç")}{" "}
        </button>
        <label>
          {ui("WAV seç ve ölç · PCM16, 16 kHz, mono")}{" "}
          <input
            type="file"
            disabled={!valid.success}
            accept=".wav"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void add(file);
            }}
          />
        </label>
      </fieldset>
      {phase === "record" && (
        <button onClick={() => end.current?.()}>
          {ui("Ölçüm kaydını bitir")}
        </button>
      )}
      <p role="status">{status}</p>
      {summarize(results).map((r) => (
        <p key={JSON.stringify([r.accent, r.condition])}>
          {r.accent} · {r.condition} · {r.correct}/{r.count}{" "}
          {ui("doğru · WER %")} {r.wer} · {r.meanMs} {ui("ms ·")} {r.failed}{" "}
          {ui("başarısız")}{" "}
        </p>
      ))}
      {results.length > 0 && (
        <button
          onClick={() => {
            setResults([]);
            setStatus("");
          }}
        >
          {ui("Ölçümleri temizle")}{" "}
        </button>
      )}
    </details>
  );
}
