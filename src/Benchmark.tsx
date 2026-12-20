import { ui } from "./locale";
import { batchQuote, type BillingLimits } from "./modelPolicy";
import { AccentBench } from "./AccentBench";
import { useRef, useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { record } from "./audio";
import { distance, phrases } from "./benchUtils";
import type { SpeechEntry } from "./speech";
interface Result {
  key: string;
  index: number;
  text: string;
  ms: number;
  fail: boolean;
}
export function Benchmark({
  voices,
  device,
}: {
  voices: SpeechEntry[];
  device: string;
}) {
  const [clips, setClips] = useState<Record<number, string>>({}),
    [ids, setIds] = useState<string[]>([]),
    [rows, setRows] = useState<Result[]>([]),
    [active, setActive] = useState(-1),
    [running, setRunning] = useState(false),
    [status, setStatus] = useState("");
  const stop = useRef<(() => void) | null>(null),
    epoch = useRef(0),
    sending = useRef(false);
  function cancel() {
    epoch.current++;
    stop.current?.();
    stop.current = null;
    if (sending.current) void invoke("stop");
    sending.current = false;
    setRunning(false);
    setActive(-1);
  }
  useEffect(() => {
    window.addEventListener("talon-lock", cancel);
    return () => {
      window.removeEventListener("talon-lock", cancel);
      cancel();
    };
  }, []);
  async function start(i: number) {
    if (active === i) {
      stop.current?.();
      return;
    }
    const t = ++epoch.current;
    setActive(i);
    setStatus("");
    function fail() {
      if (t === epoch.current) {
        setActive(-1);
        setStatus(ui("Mikrofon kaydı alınamadı."));
      }
    }
    try {
      const end = await record(
        (wav) => {
          if (t !== epoch.current) return;
          setClips((old) => ({ ...old, [i]: wav }));
          setRows([]);
          setActive(-1);
        },
        fail,
        undefined,
        device,
      );
      if (t === epoch.current) stop.current = end;
      else end();
    } catch {
      fail();
    }
  }
  const choices = [
    { id: "local", name: "Cihazdaki Whisper", url: "" },
    ...voices,
  ];
  const selected = choices.filter((v) => ids.includes(v.id));
  async function run() {
    const t = ++epoch.current;
    setRunning(true);
    try {
      const lines = await Promise.all(
        selected.map(async (v) => {
          if (v.id === "local") return v.name + " · yerel";
          const limits = await invoke<BillingLimits>("model_limits", {
            id: v.id,
          });
          const { cost, seconds, reason } = batchQuote(
            Object.values(clips),
            limits,
          );
          if (reason) throw v.name + " · " + reason;
          const price = cost
            ? (cost / 1000000).toLocaleString("tr-TR", {
                maximumFractionDigits: 6,
              }) + " USD tahmini ücret"
            : "Ücret tanımlanmamış";
          return [
            v.name,
            new URL(v.url).host,
            seconds.toFixed(1) + " sn",
            price,
          ].join(" · ");
        }),
      );
      if (
        t !== epoch.current ||
        !confirm(
          "10 kayıt aşağıdaki hedeflerde işlenecek. Ücret uygulanabilir. Onaylıyor musun?\n" +
            lines.join("\n"),
        )
      )
        return;
      setRows([]);
      sending.current = true;
      for (const [index] of phrases.entries())
        for (const v of selected) {
          if (epoch.current !== t) return;
          setStatus(v.name + " · " + (index + 1) + "/10");
          const start = performance.now();
          let text = "",
            fail = false;
          try {
            const audio = clips[index];
            if (v.id === "local")
              text = await invoke<string>("transcribe", { audio });
            else {
              const r = await invoke<{ text?: string; error?: string }>("run", {
                id: v.id,
                request: { mode: "stt", audio },
              });
              if (!r.text) throw r.error;
              text = r.text;
            }
          } catch (e) {
            text = typeof e === "string" ? e : "İstek başarısız";
            fail = true;
          }
          if (epoch.current === t)
            setRows((old) => [
              ...old,
              {
                key: v.id,
                index,
                text,
                fail,
                ms: Math.round(performance.now() - start),
              },
            ]);
        }
      if (epoch.current === t) setStatus(ui("Ölçüm tamamlandı."));
    } catch (error) {
      if (epoch.current === t)
        setStatus(
          typeof error === "string" ? error : ui("Maliyet hesaplanamadı."),
        );
    } finally {
      if (epoch.current === t) {
        sending.current = false;
        setRunning(false);
      }
    }
  }
  return (
    <>
      <AccentBench device={device} disabled={active >= 0 || running} />
      <p>
        {ui(
          "On cümleyi birer kez oku. Kayıtlar sekmeyi kapatınca silinir. İzin verdiğin her profil aynı sesleri alır.",
        )}{" "}
      </p>
      {phrases.map((line, i) => (
        <div className="row sample" key={line}>
          <span>
            {i + 1}. {line}
          </span>
          <button
            disabled={running || (active >= 0 && active !== i)}
            onClick={() => start(i)}
          >
            {active === i
              ? ui("Bitir")
              : clips[i]
                ? ui("Tekrar kaydet")
                : ui("Kaydet")}
          </button>
        </div>
      ))}
      {choices.map((v) => (
        <label className="setting" key={v.id}>
          {v.name} {v.url && new URL(v.url).host}
          <input
            type="checkbox"
            disabled={running}
            checked={ids.includes(v.id)}
            onChange={(e) =>
              setIds(
                e.target.checked
                  ? [...ids, v.id]
                  : ids.filter((id) => id !== v.id),
              )
            }
          />
        </label>
      ))}
      <button
        className="primary"
        disabled={
          !running &&
          (!ids.length || active >= 0 || Object.keys(clips).length !== 10)
        }
        onClick={running ? cancel : run}
      >
        {running ? ui("Durdur") : ui("Hedefleri incele ve karşılaştır")}
      </button>
      <p role="status">{status}</p>
      {choices.map((v) => {
        const matches = rows.filter((r) => r.key === v.id),
          ok = matches.filter((r) => !r.fail);
        if (!matches.length) return null;
        const score = ok.map((r) => distance(phrases[r.index], r.text));
        return (
          <details key={v.id}>
            <summary>
              {v.name} · {ok.length}
              {ui("/10 başarılı ·")}{" "}
              {ok.length
                ? "WER %" +
                  (
                    (100 * score.reduce((n, r) => n + r.errors, 0)) /
                    score.reduce((n, r) => n + r.words, 0)
                  ).toFixed(1) +
                  " · " +
                  Math.round(ok.reduce((n, r) => n + r.ms, 0) / ok.length) +
                  " ms ortalama"
                : ui("Ölçüm yok")}
            </summary>
            {matches.map((r) => (
              <p key={r.index}>
                {r.index + 1}. {r.text} · {r.ms} {ui("ms")}{" "}
              </p>
            ))}
          </details>
        );
      })}
      <p>
        {ui(
          "Hata oranı ve süre yalnızca başarılı kayıtlardan hesaplanır. Başarısız kayıtlar varsa sonuçlar doğrudan karşılaştırılamaz.",
        )}{" "}
      </p>
    </>
  );
}
