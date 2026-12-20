import { ui } from "./locale";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { pursue, isHandoff } from "./brain";
import { desk, type DeskRow } from "./desktopVoice";
import { guardAction } from "./outcomes";
import { operationMode } from "./operation";
import { activity } from "./workload";
import type { Entry } from "./profile";
import { askBrain } from "./brainModel";
import { requiresHuman } from "./routineCompiler";

export function BrainPanel({
  profiles,
  startOpen,
}: {
  profiles: Entry[];
  startOpen?: boolean;
}) {
  const [wins, windows] = useState<DeskRow[]>([]);
  const [target, choose] = useState("");
  const [model, pick] = useState("");
  const [alternate, pickAlternate] = useState("");
  const [goal, write] = useState("");
  const [success, expect] = useState("");
  const [busy, wait] = useState(false);
  const [trace, setTrace] = useState<string[]>([]);
  const session = useRef<AbortController | null>(null);
  const endpoint = profiles.find((p) => p.id === model);
  const backup = profiles.find((it) => it.id === alternate && it.id !== model);
  const stop = () => {
    if (session.current) {
      session.current.abort();
      setTrace(["Durduruldu. Yeni adım gönderilmeyecek."]);
    }
  };
  useEffect(() => {
    function reset() {
      stop();
      windows([]);
      choose("");
      write("");
      expect("");
      setTrace([]);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") stop();
    }
    window.addEventListener("keydown", escape);
    window.addEventListener("talon-lock", reset);
    return () => {
      stop();
      window.removeEventListener("keydown", escape);
      window.removeEventListener("talon-lock", reset);
    };
  }, [
    endpoint?.id,
    endpoint?.url,
    endpoint?.model,
    endpoint?.protocol,
    backup?.id,
    backup?.url,
    backup?.model,
    backup?.protocol,
  ]);
  async function start(preview: boolean) {
    const app = wins.find((w) => w.id === target);
    if (session.current || !app || !endpoint) return;
    if (
      !confirm(
        app.name +
          " · " +
          endpoint.url +
          "\nBu görev boyunca en fazla altı turda yalnız hedef, başarı ölçütü, görünür denetim adları ve rolleri seçilen modele iletilecek. Harici adresler her tur için ayrıca onay ister. Başlatılsın mı?",
      )
    )
      return;
    const began = performance.now();
    const controller = new AbortController();
    session.current = controller;
    wait(true);
    setTrace([]);
    const job = activity("Karar döngüsü", "Pencere doğrulanıyor", stop);
    const note = (msg: string) => {
      job.update(msg);
      setTrace((rows) => [...rows, msg].slice(-12));
    };
    const check = () => {
      if (performance.now() - began >= 180000) controller.abort();
      if (controller.signal.aborted) throw "Görev durdu.";
    };

    let inputMark: number | undefined;
    let planning: AbortController | undefined;
    let selectedProfile = endpoint;
    const abortPlan = () => planning?.abort();
    controller.signal.addEventListener("abort", abortPlan, { once: true });
    const timer = setTimeout(stop, 180000);
    try {
      const mode = await operationMode();
      const result = await pursue(
        goal,
        success,
        preview || !["normal", "drive"].includes(mode),
        {
          check,
          note,
          async approve(question) {
            if (!confirm(question)) return false;
            inputMark = await invoke<number>("input_mark");
            return true;
          },
          delay: () => new Promise((resolve) => setTimeout(resolve, 300)),
          async read() {
            if ((await operationMode()) !== mode) throw "Çalışma kipi değişti.";
            check();
            const current = (await desk("windows")).rows.find(
              (r) => r.id === target,
            );
            if (
              !current ||
              current.app !== app.app ||
              current.name !== app.name ||
              requiresHuman(current.name)
            )
              throw "Pencere değişti veya doğrulama gerekiyor.";
            check();
            return (await desk("controls", target)).rows;
          },
          stopPlan: abortPlan,
          async plan(prompt, evidence) {
            check();
            const child = new AbortController();
            planning = child;
            try {
              const run = () =>
                askBrain(
                  selectedProfile,
                  prompt,
                  { ocr: evidence },
                  child.signal,
                );
              try {
                const result = await run();
                if (
                  !backup ||
                  backup.id === selectedProfile.id ||
                  !isHandoff(result)
                )
                  return result;
              } catch (error) {
                check();
                if (
                  child.signal.aborted ||
                  !backup ||
                  backup.id === selectedProfile.id ||
                  (typeof error === "string" &&
                    /iptal|kapalı|engellendi|izin/iu.test(error))
                )
                  throw error;
              }
              check();
              if (
                child.signal.aborted ||
                !backup ||
                !confirm(
                  "Karar devri · " +
                    backup.name +
                    " (" +
                    backup.url +
                    ")\nGörev, doğrulanan adımlar ve güncel denetimleri bu modele aktararak devam et?",
                )
              )
                throw "Karar devri iptal edildi.";
              selectedProfile = backup;
              note("Görev devredildi · " + backup.name);
              return await run();
            } finally {
              if (planning === child) planning = undefined;
            }
          },
          async show(row) {
            const reply = await desk("locate", target, row.id);
            if (reply.note !== "Hedef gösterildi.") throw reply.note;
          },
          async apply(row, verify) {
            if (
              inputMark === undefined ||
              inputMark !== (await invoke<number>("input_mark"))
            )
              throw "Yeni giriş algılandı. Kontrol sende.";
            check();
            await guardAction(
              "Etkinleştir",
              [target, row.id],
              async () => {
                check();
                if ((await operationMode()) !== mode)
                  throw "Çalışma kipi değişti.";
                check();
                const reply = await desk("invoke", target, row.id);
                check();
                if (
                  !/^(Öğe seçimi istendi|Durum değişikliği istendi|Menünün açılması istendi|Tek etkinleştirme isteği gönderildi|İşlem belirsiz)/u.test(
                    reply.note,
                  )
                )
                  throw reply.note;
                note("Sonuç denetleniyor · " + row.name);
                await verify();
              },
              () => false,
            );
          },
        },
      );
      check();
      note(
        result + " · " + Math.round((performance.now() - began) / 1000) + " sn",
      );
    } catch (e) {
      if (!controller.signal.aborted)
        note(
          typeof e === "string"
            ? e
            : "Karar biçimi doğrulanamadı. İşlem durdu.",
        );
    } finally {
      abortPlan();
      controller.signal.removeEventListener("abort", abortPlan);
      clearTimeout(timer);
      job.done();
      wait(false);
      session.current = null;
    }
  }
  return (
    <details
      open={startOpen}
      ref={(el) => {
        if (el && startOpen && el.open) el.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary>{ui("Karar döngüsü")}</summary>
      <p>
        {ui(
          "Hedefini ve işlem bittiğinde görünmesi gereken etkin denetimin adını yaz. Talon her adımı önce gösterir. Esc ile durdur.",
        )}{" "}
      </p>
      <fieldset disabled={busy}>
        <label>
          {ui("Planlama modeli")}{" "}
          <select value={model} onChange={(e) => pick(e.target.value)}>
            <option value="">{ui("Profil seç")}</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui("İzinli devir modeli")}{" "}
          <select
            value={alternate}
            onChange={(e) => pickAlternate(e.target.value)}
          >
            <option value="">{ui("Devretme")}</option>
            {profiles
              .filter((it) => it.id !== model)
              .map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} · {it.model}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          onClick={async () => {
            choose("");
            windows([]);
            try {
              windows((await desk("windows")).rows);
            } catch {
              setTrace(["Pencere iznini kontrol et."]);
            }
          }}
        >
          {ui("Pencereleri tara")}{" "}
        </button>
        <label>
          {ui("Pencere")}{" "}
          <select value={target} onChange={(e) => choose(e.target.value)}>
            <option value="">{ui("Hedef seç")}</option>
            {wins.map((w) => (
              <option key={w.id} value={w.id}>
                {w.app} · {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui("Görev")}{" "}
          <input
            maxLength={400}
            value={goal}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <label>
          {ui("Başarı ölçütü · Denetim adı")}{" "}
          <input
            maxLength={120}
            value={success}
            onChange={(e) => expect(e.target.value)}
          />
        </label>
        <div className="row">
          {[true, false].map((preview) => (
            <button
              type="button"
              key={String(preview)}
              disabled={!endpoint || !target || !goal.trim() || !success.trim()}
              onClick={() => void start(preview)}
            >
              {preview ? ui("İlk adımı göster") : ui("Adım adım ilerle")}
            </button>
          ))}
        </div>
      </fieldset>
      {busy && (
        <button type="button" onClick={stop}>
          {ui("Görevi durdur")}{" "}
        </button>
      )}
      <ol aria-live="polite">
        {trace.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ol>
    </details>
  );
}
