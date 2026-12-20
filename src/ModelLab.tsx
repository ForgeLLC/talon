import { ui } from "./locale";
import { track } from "./workload";
import { circuit } from "./strategy";
import type { Speaker } from "./preferences";
import {
  backupRequest,
  batchQuote,
  type BillingLimits,
  suggestions,
  type ModelRequest,
  type Policy,
} from "./modelPolicy";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Entry } from "./profile";
import type { SpeechEntry } from "./speech";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
interface Props {
  speakers?: Speaker[];
  items: Entry[];
  voices: SpeechEntry[];
  pending: boolean;
  perform: (fn: () => Promise<void>) => Promise<void>;
}
interface Limits extends BillingLimits {
  quota: string | null;

  checked: number | null;
}
interface Reply {
  text?: string;
  error?: string;
  transient?: boolean;
}
const breaker = circuit();
async function limited(input: { id: string; request: unknown }) {
  breaker.check(input.id);
  try {
    const stt =
      typeof input.request === "object" &&
      input.request !== null &&
      "mode" in input.request &&
      input.request.mode === "stt";
    const result = await track(
      stt ? "Ses çözümleme" : "Model yanıtı",
      "Sağlayıcı bekleniyor",
      () => invoke<Reply>("run", input),
      () => {
        void invoke("stop");
      },
    );
    breaker.end(input.id, !!result.transient && !!result.error);
    return result;
  } catch (e) {
    breaker.end(input.id, false);
    throw e;
  }
}
let policyVersion = 0;
export function clearBackups() {
  policyVersion++;
}
const policy = (id: string) => invoke<Policy | null>("model_backup", { id });
async function confirmAudio(id: string, audio: string, backup = false) {
  const limits = await invoke<Limits>("model_limits", { id });
  const { seconds, cost, reason } = batchQuote([audio], limits);
  if (reason) throw reason;
  if (
    seconds >= 10 &&
    !confirm(
      (backup ? "Yedek profil · " : "") +
        seconds.toFixed(1) +
        " saniye · " +
        (cost
          ? fmt(cost) + " tahmini ücret"
          : "Ücret tanımlanmamış, maliyet bilinmiyor") +
        ". Ses gönderilsin mi?",
    )
  )
    throw "Ses gönderilmedi.";
}
export async function runSpeechWithFallback(id: string, audio: string) {
  const version = policyVersion,
    request = { mode: "stt", audio };
  await confirmAudio(id, audio);
  if (version !== policyVersion) throw "Çalışma alanı değişti.";
  const first = await limited({ id, request });
  if (!first.transient || !first.error || version !== policyVersion)
    return first;
  const b = await policy(id);
  if (!b?.scopes.includes("audio")) return first;
  await confirmAudio(b.id, audio, true);
  if (version !== policyVersion || (await policy(id))?.id !== b.id)
    return first;
  return limited({ id: b.id, request });
}
export async function runWithFallback(input: {
  id: string;
  request: ModelRequest;
  single?: boolean;
}): Promise<Reply> {
  const { request, id } = input,
    version = policyVersion;
  if (request.audio) await confirmAudio(id, request.audio);
  if (version !== policyVersion) throw "Çalışma alanı değişti.";
  const first = await limited({ id, request });
  if (input.single) return first;
  if (!first.error || !first.transient || version !== policyVersion)
    return first;
  const fallback = await policy(id);
  if (!fallback) return first;
  const next = backupRequest(request, fallback);
  if (!next) return first;
  if (next.audio) await confirmAudio(fallback.id, next.audio, true);
  if (
    version !== policyVersion ||
    JSON.stringify(await policy(id)) !== JSON.stringify(fallback)
  )
    return first;
  const result = await limited({ id: fallback.id, request: next });
  return result.text
    ? { text: "Yedek · " + fallback.name + "\n" + result.text }
    : { error: "Yedek bağlantısı · " + (result.error || "Yanıt alınamadı.") };
}
interface Evaluation {
  profile: string;
  answer: string;
}
const million = 1000000;
const price = z.number().nonnegative().max(million);
const prices = z.object({
  ceiling: z.number().int().min(0).max(4294967295),
  cap: price,
  fee: price,
  minute: price,
});
const fmt = (n: number) =>
  (n / million).toLocaleString("tr-TR", { maximumFractionDigits: 6 }) + " USD";
async function probeAudio() {
  const voice = await invoke<string>("speak", { text: "Merhaba dünya" });
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const audio = await ctx.decodeAudioData(
    Uint8Array.from(atob(voice), (c) => c.charCodeAt(0)).buffer,
  );
  const pcm = audio.getChannelData(0);
  const buffer = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(buffer.buffer);
  for (const [tag, offset] of [
    ["RIFF", 0],
    ["WAVEfmt ", 8],
    ["data", 36],
  ] as const)
    buffer.set(new TextEncoder().encode(tag), offset);
  for (const [offset, value] of [
    [4, buffer.length - 8],
    [16, 16],
    [24, 16000],
    [28, 32000],
    [40, buffer.length - 44],
  ])
    view.setUint32(offset, value, true);
  for (const [offset, value] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    view.setUint16(offset, value, true);
  pcm.forEach((v, i) =>
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(v, 1)) * 32767, true),
  );
  let raw = "";
  for (let i = 0; i < buffer.length; i += 8192)
    raw += String.fromCharCode(...buffer.subarray(i, i + 8192));
  return btoa(raw);
}
function visionSample() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 224;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw "Görsel üretilemedi.";
  const color = crypto.getRandomValues(new Uint8Array(1))[0] % 2;
  ctx.fillStyle = color ? "red" : "blue";
  ctx.fillRect(0, 0, 224, 224);
  return {
    image: canvas.toDataURL("image/jpeg").split(",")[1],
    expected: color ? "kırmızı" : "mavi",
  };
}
async function run(id: string, request: unknown, candidate?: string) {
  const result = await invoke<Reply>("run", { id, request, candidate });
  if (!result.text) throw result.error || "Yanıt yok.";
  return result.text;
}
export function ModelLab({
  speakers = [],
  items,
  voices,
  pending,
  perform,
}: Props) {
  const profiles = [...items, ...voices, ...speakers];
  const [id, setId] = useState(profiles[0]?.id ?? "");
  const [hardware, setHardware] = useState("");
  const profile = profiles.find((p) => p.id === id);
  return (
    <div className="grid gap-4">
      <button
        disabled={pending}
        onClick={() =>
          perform(async () => {
            const { ram, vram, available } = await invoke<{
              ram: number;
              vram: number;
              available: number;
            }>("model_hardware");
            const list = suggestions(ram, vram, available);
            setHardware(
              "RAM " +
                ram +
                " GiB · Boş " +
                available +
                " GiB · " +
                (vram ? "VRAM " + vram + " GiB" : "VRAM okunamadı") +
                "\n4 bit için tahmini çalışma belleği, kısa bağlam ve 1,5 GiB çalışma payı. GPU kullanılabilirliği yükle değişir.\n" +
                (list.join("\n") || "Şu an yeterli boş bellek görünmüyor."),
            );
          })
        }
      >
        {ui("Yerel donanım önerisi")}{" "}
      </button>
      {hardware && <p className="whitespace-pre-wrap">{hardware}</p>}
      {profile ? (
        <>
          <label>
            {ui("İncelenecek profil")}{" "}
            <select
              disabled={pending}
              value={id}
              onChange={(e) => setId(e.target.value)}
            >
              {profiles.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.model}
                </option>
              ))}
            </select>
          </label>
          <Inspector
            key={id}
            {...{ profile, items, voices, pending, perform }}
          />
        </>
      ) : (
        <p>{ui("Önce bir model veya ses profili kaydet.")}</p>
      )}
    </div>
  );
}
function Inspector({
  voices,
  profile,
  items,
  pending,
  perform,
}: Props & { profile: Entry | SpeechEntry | Speaker }) {
  const { id, url } = profile;
  const tts = profile.protocol === "tts-compatible";
  const speech = profile.protocol.startsWith("stt-");
  const [limits, setLimits] = useState<Limits>();
  const [seconds, setSeconds] = useState(30);
  const [candidate, setCandidate] = useState("");
  const [prompt, setPrompt] = useState("");
  const [other, setOther] = useState("");
  const [results, setResults] = useState<Evaluation[]>([]);
  const [winner, vote] = useState(-1);
  const [note, setNote] = useState("");
  const [backup, setBackup] = useState(""),
    [scopes, setScopes] = useState<string[]>(speech ? ["audio"] : ["text"]);
  const targets = (speech ? voices : items).filter((v) => v.id !== id);
  useEffect(() => {
    let active = true;
    void policy(id)
      .then((v) => {
        if (active && v) {
          setBackup(v.id);
          setScopes(v.scopes);
        }
      })
      .catch(() => setNote("Yedek politikası okunamadı."));
    return () => {
      active = false;
    };
  }, [id]);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.infer<typeof prices>>({ resolver: zodResolver(prices) });
  useEffect(() => {
    let active = true;
    void invoke<Limits>("model_limits", { id })
      .then((v) => {
        if (active) {
          setLimits(v);
          reset({
            ceiling: v.ceiling,
            cap: v.cap / million,
            fee: v.fee / million,
            minute: v.minute / million,
          });
        }
      })
      .catch(() => {
        if (active) setNote("Fiyatlandırma okunamadı.");
      });
    return () => {
      active = false;
    };
  }, [id, reset]);
  const task = (action: () => Promise<string>) =>
    perform(async () => {
      setNote("");
      try {
        setNote(await action());
      } finally {
        setLimits(await invoke<Limits>("model_limits", { id }));
      }
    });
  const test = async (key?: string) => {
    const response = await run(
      id,
      speech
        ? { mode: "stt", audio: await probeAudio() }
        : { mode: "test", messages: [] },
      key,
    );
    if (key) setCandidate("");
    return (key ? "Anahtar yenilendi. " : "") + response;
  };
  return (
    <fieldset disabled={pending} className="grid gap-3 min-w-0">
      <p>
        {new URL(url).host}{" "}
        {ui("· Denemeler ücretli olabilir. Örnek ses cihazda üretilir.")}{" "}
      </p>
      {!tts && (
        <>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => task(() => test())}>
              {speech ? ui("Örnek sesi çöz") : ui("Bağlantı tanısı")}
            </button>
            {!speech && (
              <>
                <button
                  onClick={() =>
                    task(async () => {
                      const { image, expected } = visionSample();
                      const text = await run(id, {
                        mode: "chat",
                        screen: { image },
                        messages: [
                          {
                            role: "user",
                            content:
                              "Bu görselin rengini tek Türkçe kelimeyle söyle.",
                          },
                        ],
                      });
                      return text
                        .trim()
                        .toLocaleLowerCase("tr")
                        .replace(/[.!]/g, "") === expected
                        ? "Görsel testi geçti."
                        : "Renk doğrulanamadı. Yanıt · " + text;
                    })
                  }
                >
                  {ui("Görüntü")}{" "}
                </button>
                <button
                  onClick={() =>
                    task(() => run(id, { mode: "tools", messages: [] }))
                  }
                >
                  {ui("Araç çağrısı")}{" "}
                </button>
                <button
                  onClick={() =>
                    task(async () => {
                      const text = await run(id, {
                        mode: "chat",
                        audio: await probeAudio(),
                        messages: [
                          { role: "user", content: "Yalnızca duyduğunu yaz." },
                        ],
                      });
                      return /merhaba\W+dünya/iu.test(text)
                        ? "Ses testi geçti."
                        : "Ses doğrulanamadı. Yanıt · " + text;
                    })
                  }
                >
                  {ui("Ses girdisi")}{" "}
                </button>
              </>
            )}
          </div>
          <label>
            {ui("Yeni anahtar")}{" "}
            <input
              type="password"
              autoComplete="off"
              maxLength={1200}
              value={candidate}
              onChange={(e) => setCandidate(e.target.value)}
            />
          </label>
          <button
            disabled={!candidate.trim()}
            onClick={() => task(() => test(candidate.trim()))}
          >
            {ui("Sına ve başarılıysa değiştir")}{" "}
          </button>
        </>
      )}{" "}
      {note && <p aria-live="polite">{note}</p>}
      {!tts && targets.length > 0 && (
        <details>
          <summary>
            {ui("Kesinti politikası ·")}{" "}
            {targets.find((v) => v.id === backup)?.name || ui("Kapalı")}
          </summary>
          <label>
            {ui("Yedek hedef")}{" "}
            <select
              value={backup}
              onChange={(e) => {
                setBackup(e.target.value);
                setScopes(speech ? ["audio"] : ["text"]);
              }}
            >
              <option value="">{ui("Kapalı")}</option>
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {new URL(p.url).host}
                </option>
              ))}
            </select>
          </label>
          {backup &&
            !speech &&
            [
              ["history", "Sohbet geçmişi ve eklenen kişisel notlar"],
              ["screen", "Ekran görüntüsü veya OCR metni"],
              ["audio", "Ses kaydı"],
            ].map(([key, title]) => (
              <label key={key} className="flex items-center justify-between">
                {ui(title)}
                <input
                  style={{ width: 18 }}
                  type="checkbox"
                  checked={scopes.includes(key)}
                  onChange={(e) =>
                    setScopes(
                      e.target.checked
                        ? [...scopes, key]
                        : scopes.filter((v) => v !== key),
                    )
                  }
                />
              </label>
            ))}
          <p>
            {ui(
              "Yalnızca geçici hata ve kota kesintisinde tek deneme yapılır.",
            )}{" "}
            {speech
              ? ui("Ses kaydının tamamı gönderilir.")
              : ui(
                  "Son metin veya ses dökümü her zaman dahildir. Ek veri türlerine izin verilmediyse ilgili istek aktarılmaz.",
                )}
          </p>
          <button
            type="button"
            onClick={() =>
              task(async () => {
                const dest = targets.find((p) => p.id === backup);
                if (
                  backup &&
                  (!dest ||
                    !confirm(
                      "Bu çalışma alanında seçtiğin veriler " +
                        new URL(dest.url).host +
                        " adresine kesinti anında otomatik gönderilsin mi?",
                    ))
                )
                  return "Değişiklik uygulanmadı.";
                await invoke("model_backup", { id, target: backup, scopes });
                clearBackups();
                return "Yedek politikası kaydedildi.";
              })
            }
          >
            {ui("Politikayı kaydet")}{" "}
          </button>
        </details>
      )}
      {limits && (
        <details>
          <summary>
            {ui("Tahmini harcama ·")} {fmt(limits.used)}
          </summary>
          <p>
            {ui("Görev sayısı ·")} {limits.total} /{" "}
            {limits.ceiling || ui("Sınırsız")}
          </p>
          {limits.cap > 0 && (
            <p>
              {ui("Kalan tahmini bütçe ·")}{" "}
              {fmt(Math.max(0, limits.cap - limits.used))}
            </p>
          )}
          {limits.ceiling > 0 && (
            <p>
              {ui("Kalan görev ·")} {Math.max(0, limits.ceiling - limits.total)}
            </p>
          )}
          <p>
            {ui("Son bildirilen kota")}{" "}
            {limits.checked
              ? new Date(limits.checked * 1000).toLocaleString("tr-TR")
              : ""}{" "}
            · {limits.quota || ui("Üstbilgi alınmadı")}
          </p>
          <form
            onSubmit={handleSubmit((v) =>
              task(async () => {
                await invoke("model_limits", {
                  id,
                  ceiling: v.ceiling,
                  pricing: [v.cap, v.fee, v.minute].map((n) =>
                    Math.round(n * million),
                  ),
                });
                return "Ücretler kaydedildi.";
              }),
            )}
          >
            {(
              [
                ["cap", "Toplam tavan"],
                ["fee", "İstek başına"],
                ["minute", "Ses dakikası"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {ui(label)} {ui("(USD)")}{" "}
                <input
                  type="number"
                  required
                  min={0}
                  step={0.000001}
                  max={million}
                  {...register(key, { valueAsNumber: true })}
                />
              </label>
            ))}
            <label>
              {ui("Kesin görev sınırı")}{" "}
              <input
                type="number"
                min="0"
                max="4294967295"
                step="1"
                required
                {...register("ceiling", { valueAsNumber: true })}
              />
            </label>
            <button className="primary">{ui("Ücretleri kaydet")}</button>
            {Object.keys(errors).length > 0 && (
              <p className="wide">{ui("Ücretleri kontrol edin.")}</p>
            )}
          </form>
          <p>
            {ui(
              "0 tavan sınırsızdır. Kesin sınır Talon görevlerini sayar. Tek görev sağlayıcıya birden fazla istek yapabilir. Tahmini toplam profili açtığından beri tanımladığın fiyatlarla hesaplanır. Başarısız istekler de sayılır. Gerçek fatura farklı olabilir.",
            )}{" "}
          </p>
          <label>
            {ui("Ses tahmini ·")} {seconds} {ui("saniye ·")}{" "}
            {limits.fee || limits.minute
              ? fmt(limits.fee + Math.ceil((limits.minute * seconds) / 60))
              : ui("Ücret tanımlanmamış")}
            <input
              type="range"
              value={seconds}
              min={1}
              max={45}
              onChange={(e) => setSeconds(Number(e.target.value))}
            />
          </label>
        </details>
      )}
      {!tts && !speech && items.length > 1 && (
        <details>
          <summary>{ui("İki profili kör karşılaştır")}</summary>
          <label>
            {ui("İkinci profil")}{" "}
            <select
              value={other}
              onChange={(e) => {
                setOther(e.target.value);
                setResults([]);
              }}
            >
              <option value="">{ui("Seç")}</option>
              {items
                .filter((i) => i.id !== id)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} · {i.model}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {ui("Ortak komut")}{" "}
            <input
              value={prompt}
              maxLength={3000}
              onChange={(e) => {
                setPrompt(e.target.value);
                setResults([]);
              }}
            />
          </label>
          <button
            disabled={!other || !prompt.trim()}
            onClick={() =>
              task(async () => {
                setResults([]);
                vote(-1);
                const second = items.find((i) => i.id === other);
                if (!second) throw "Profil bulunamadı.";
                const answers: Evaluation[] = [];
                for (const p of [profile, second])
                  answers.push({
                    profile: p.name + " · " + p.model,
                    answer: await run(p.id, {
                      mode: "chat",
                      messages: [{ role: "user", content: prompt }],
                    }),
                  });
                if (crypto.getRandomValues(new Uint8Array(1))[0] % 2)
                  answers.reverse();
                setResults(answers);
                return "Oy verince modeller görünür.";
              })
            }
          >
            {ui("Komutu iki profile gönder")}{" "}
          </button>
          {results.map((v, i) => (
            <section key={i}>
              <button disabled={winner >= 0} onClick={() => vote(i)}>
                {winner === i ? ui("Seçimin · ") : ""}
                {winner < 0
                  ? i
                    ? ui("B yanıtını seç")
                    : ui("A yanıtını seç")
                  : v.profile}
              </button>
              <p className="whitespace-pre-wrap">{v.answer}</p>
            </section>
          ))}
        </details>
      )}
    </fieldset>
  );
}
