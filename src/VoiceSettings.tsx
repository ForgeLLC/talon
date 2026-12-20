import { Channel, invoke } from "@tauri-apps/api/core";
import { ui } from "./locale";
import { useEffect, useRef, useState } from "react";
import type { Preferences } from "./preferences";
import type { Voice } from "./voice";
import "./voice.css";

type Pack = "voice" | "gpu";
function VoicePacks({ offline }: { offline: boolean }) {
  const [installed, setInstalled] = useState<Record<Pack, boolean>>();
  const [current, setCurrent] = useState<Pack>();
  const [percent, setPercent] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void invoke<Record<Pack, boolean>>("voice_status")
      .then(setInstalled)
      .catch(() => setMessage("İndirme motoru kullanılamıyor."));
  }, []);
  async function install(kind: Pack) {
    const progress = new Channel<number>();
    progress.onmessage = setPercent;
    setCurrent(kind);
    setPercent(0);
    setMessage("");
    try {
      await invoke("install_voice", { kind, progress });
      setInstalled((old) => old && { ...old, [kind]: true });
      setMessage("Whisper kuruldu. Mikrofonu kullanabilirsin.");
    } catch (e) {
      setMessage(String(e));
    } finally {
      setCurrent(undefined);
    }
  }
  return (
    <div className="wide">
      <p>{ui("Yerel ses tanıma · GitHub’dan indir ve kur")}</p>
      {(["voice", "gpu"] as const).map((kind) => (
        <button
          type="button"
          key={kind}
          disabled={!installed || offline || !!current || installed[kind]}
          onClick={() => void install(kind)}
        >
          {kind === "voice" ? "CPU Base · 135 MB" : "NVIDIA Turbo · 992 MB"} ·{" "}
          {installed?.[kind]
            ? ui("Kurulu")
            : current === kind
              ? percent === 100
                ? ui("Doğrulanıyor…")
                : percent + "%"
              : ui("Kur")}
        </button>
      ))}
      {current && (
        <>
          <progress aria-label="Whisper" max={100} value={percent} />
          <button
            type="button"
            onClick={() =>
              void invoke("pause_download").catch(() =>
                setMessage("İndirme motoru kullanılamıyor."),
              )
            }
          >
            {ui("İptal")}
          </button>
        </>
      )}
      <p role="status">
        {ui(
          offline
            ? "Çevrimdışı kilit açık."
            : message ||
                "NVIDIA için uyumlu ekran kartı gerekir. CPU paketi yedek olarak da çalışır.",
        )}
      </p>
    </div>
  );
}
interface Props {
  value: Preferences;
  onChange: (value: Preferences) => void;
}
export function VoiceSettings({ value, onChange }: Props) {
  const v = value.voice,
    mic = v[v.profile];
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const active = useRef(true),
    cleanup = useRef<() => void>(() => {});
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      cleanup.current();
    };
  }, []);
  const update = (diff: Partial<Voice>) =>
    onChange({ ...value, voice: { ...v, ...diff } });
  async function sample(calibrate: boolean) {
    setBusy(true);
    setStatus(
      calibrate
        ? ui("İki saniye sessiz kal. Ortam ölçülüyor…")
        : ui("Mikrofonlar aranıyor…"),
    );
    let stream: MediaStream | undefined, ctx: AudioContext | undefined;
    const close = () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx.state !== "closed") void ctx.close();
    };
    cleanup.current = close;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: calibrate && mic.device ? { exact: mic.device } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!active.current) return;
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "audioinput" && d.deviceId,
      );
      if (!active.current) return;
      setDevices(list);
      if (!calibrate) {
        setStatus(list.length + " mikrofon bulundu.");
        return;
      }
      ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(analyser);
      await ctx.resume();
      const buffer = new Float32Array(analyser.fftSize),
        levels: number[] = [];
      for (let i = 0; i < 40; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (!active.current) return;
        analyser.getFloatTimeDomainData(buffer);
        levels.push(
          Math.sqrt(buffer.reduce((sum, x) => sum + x * x, 0) / buffer.length),
        );
      }
      const threshold = Math.max(
        0.003,
        Math.min(0.15, levels.sort((a, b) => a - b)[32] * 3),
      );
      update({ [v.profile]: { ...mic, threshold } });
      setStatus("Ölçülen eşik " + threshold.toFixed(4) + ".");
    } catch {
      setStatus(ui("Mikrofon açılamadı. İzni ve aygıtı kontrol et."));
    } finally {
      close();
      if (active.current) setBusy(false);
    }
  }
  return (
    <fieldset className="voiceGrid" disabled={busy}>
      <VoicePacks offline={value.offline} />
      <label>
        {ui("Mikrofon profili")}{" "}
        <select
          value={v.profile}
          onChange={(e) =>
            update({ profile: e.target.value === "desk" ? "desk" : "headset" })
          }
        >
          <option value="desk">{ui("Masa mikrofonu")}</option>
          <option value="headset">{ui("Kulaklık")}</option>
        </select>
      </label>
      <label>
        {ui("Ses girişi")}{" "}
        <select
          value={mic.device}
          onChange={(e) =>
            update({ [v.profile]: { ...mic, device: e.target.value } })
          }
        >
          <option value="">{ui("Sistem varsayılanı")}</option>
          {mic.device && !devices.some((d) => d.deviceId === mic.device) && (
            <option value={mic.device}>{ui("Kayıtlı mikrofon")}</option>
          )}
          {devices.map((d, i) => (
            <option value={d.deviceId} key={d.deviceId}>
              {d.label || "Mikrofon " + (i + 1)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" onClick={() => void sample(false)}>
        {ui("Aygıtları bul")}{" "}
      </button>
      <button type="button" onClick={() => void sample(true)}>
        {ui("Sessizliği ölç · 2 sn")}{" "}
      </button>
      {status && (
        <span className="wide" role="status">
          {status}
        </span>
      )}
      <label>
        {ui("Konuşma eşiği ·")} {mic.threshold.toFixed(3)}
        <input
          type="range"
          min=".003"
          max=".15"
          step=".001"
          value={mic.threshold}
          onChange={(e) =>
            update({
              [v.profile]: { ...mic, threshold: e.target.valueAsNumber },
            })
          }
        />
      </label>
      <label>
        {ui("Minimum duraklama ·")} {v.pause} {ui("ms")}{" "}
        <input
          type="range"
          min="350"
          max="1600"
          step="50"
          value={v.pause}
          onChange={(e) => update({ pause: e.target.valueAsNumber })}
        />
      </label>
      <label>
        {ui("Uyandırma sözü")}{" "}
        <input
          maxLength={40}
          value={v.wake}
          onChange={(e) => update({ wake: e.target.value })}
          placeholder={ui("Kapalı")}
        />
      </label>
      <label>
        {ui("Dikte kipi")}{" "}
        <select
          value={v.mode}
          onChange={(e) => update({ mode: e.target.value as Voice["mode"] })}
        >
          <option value="command">{ui("Kısa komut")}</option>
          <option value="prose">{ui("Serbest metin")}</option>
          <option value="code">{ui("Kod")}</option>
        </select>
      </label>
      <p className="wide">
        {ui(
          "Sürekli dinlemede uyandırma sözü her komutun başında cihazda aranır. Uyandırma sözü kullanılırken ses yalnızca cihazda çözümlenir. Dikte kiplerinde çubuk taslağını göndermek için “dikteyi gönder” de.",
        )}{" "}
      </p>
      {(
        [
          ["learn", "Düzeltmelerden yazım öğren"],
          ["partial", "Yerel canlı önizleme"],
          ["interrupt", "Sözümü kesince dur"],
          ["bilingual", "İngilizce teknik terimler"],
          ["timing", "Gecikme dökümü"],
        ] as const
      ).map(([key, label]) => (
        <label key={key} className="voiceToggle">
          <input
            type="checkbox"
            checked={v[key]}
            onChange={(e) => update({ [key]: e.target.checked })}
          />
          {ui(label)}
        </label>
      ))}
      <label>
        {ui("Okuma hızı ·")} {v.pace.toFixed(2)}×
        <input
          type="range"
          min=".65"
          max="1.7"
          step=".05"
          value={v.pace}
          onChange={(e) => update({ pace: e.target.valueAsNumber })}
        />
      </label>
      <label>
        {ui("Okuma öncesi bekleme ·")} {v.delay} {ui("ms")}{" "}
        <input
          type="range"
          min="0"
          max="1600"
          step="50"
          value={v.delay}
          onChange={(e) => update({ delay: e.target.valueAsNumber })}
        />
      </label>
      {(
        [
          ["dictionary", "Kişisel yazım", "talın=Talon"],
          ["pronounce", "Sesli okunuş", "API=ey pi ay"],
          ["aliases", "Komut takma adları", "notlar=Not Defteri’ni aç"],
        ] as const
      ).map(([key, label, hint]) => (
        <label key={key} className="wide">
          {ui(label)}
          <textarea
            rows={2}
            maxLength={2400}
            value={v[key]}
            onChange={(e) => update({ [key]: e.target.value })}
            placeholder={hint}
          />
        </label>
      ))}
      <label className="wide">
        {ui("Vurgulanacak kelimeler")}{" "}
        <input
          maxLength={500}
          value={v.emphasis}
          onChange={(e) => update({ emphasis: e.target.value })}
          placeholder={ui("Talon, önemli, dikkat")}
        />
      </label>
      <p className="wide">
        {ui(
          "Çubukta “Talın yerine Talon yaz” dediğinde kalıcı düzeltme için onay istenir. Yerel çift dilli düzyazı ve kod diktesinde dil otomatik belirlenir. Sesli hizmetler kendi dil ayarlarını kullanır.",
        )}{" "}
      </p>
      <p className="wide">
        {ui(
          "Her satıra bir eşleştirme yaz. Örneğin “notlar=Not Defteri’ni aç”. Çubukta “kontroller” diyerek sesle gezinme listesini göster.",
        )}{" "}
      </p>
    </fieldset>
  );
}
