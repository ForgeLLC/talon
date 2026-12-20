import { ui } from "./locale";
import { perform } from "./demo";
import RoutineLibrary from "./RoutineLibrary";
import type { Preferences } from "./preferences";
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import {
  create,
  next,
  plugin,
  snapshot,
  tools,
  type Step,
  type Routine,
} from "./flowState";
interface Plan {
  rows: { group: string; original: string; name: string; conflict: boolean }[];
  skipped: number;
}
const empty = create({
  name: "Yeni akış",
  steps: [{ tool: "question", when: "always" }],
});
export function Workflows({ prefs }: { prefs: Preferences }) {
  const [recording, record] = useState(false);
  const [limit, more] = useState(100);
  const [state, set] = useState<Routine>(empty),
    [pending, wait] = useState(true),
    [note, status] = useState(""),
    [allowed, grant] = useState<string[]>([]),
    [dirty, mark] = useState(false),
    [folder, path] = useState(""),
    [plan, display] = useState<Plan>();
  useEffect(() => {
    let alive = true;
    invoke("workflow_load")
      .then((data) => {
        if (alive && data) set(snapshot.parse(data));
      })
      .catch(() => {
        if (alive) status("Akış yüklenemedi.");
      })
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  const { steps, name } = state.plan;
  const current = steps[state.index];
  async function run(job: () => Promise<void>) {
    wait(true);
    status("");
    try {
      await job();
    } catch (e) {
      status(
        typeof e === "string"
          ? e
          : "Adımları kontrol et. Koşullu adımlardan önce soru ekle.",
      );
    } finally {
      wait(false);
    }
  }
  async function save(data: Routine) {
    const valid = snapshot.parse(data);
    await invoke("workflow_save", { data: valid });
    set(valid);
    mark(false);
  }
  function edit(steps: Step[], title = name) {
    set(create({ name: title, steps }));
    mark(true);
    status("");
  }
  function replace(i: number, patch: Partial<Step>) {
    edit(steps.map((s, j) => (i === j ? { ...s, ...patch } : s)));
  }
  function move(i: number, delta: number) {
    const items = [...steps];
    items.splice(i + delta, 0, ...items.splice(i, 1));
    edit(items);
  }
  async function execute() {
    if (
      current.tool === "question" ||
      prefs.disabledTools.includes(current.tool) ||
      !allowed.includes(current.tool) ||
      !confirm(
        tools[current.tool] +
          (current.tool === "site" ? " · " + prefs.allowedSite : "") +
          " işlemi onaylansın mı?",
      )
    )
      return;
    await save({ ...state, verify: true });
    await Promise.race([
      perform(current.tool),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject("Sonuç belirsiz. Hedefi doğrulamadan yeniden çalıştırma."),
          15000,
        ),
      ),
    ]);
  }
  return (
    <fieldset disabled={pending} className="grid gap-4 min-w-0">
      <h3>{ui("Yerel iş akışı")}</h3>
      <RoutineLibrary flow={state.plan} />
      <p>
        {ui(
          "Dock’ta “gösterimi başlat” de. Uygulama açma, kaydırma, sekme ve yakınlaştırma komutlarını dene. “Gösterimi bitir” ile kaydet.",
        )}{" "}
      </p>
      <button
        onClick={() =>
          void run(async () => {
            const plan = plugin.parse(state.plan);
            status(
              plan.steps
                .map(
                  (item, i) =>
                    i +
                    1 +
                    ". " +
                    tools[item.tool] +
                    " · " +
                    { always: "her zaman", yes: "evetse", no: "hayırsa" }[
                      item.when
                    ] +
                    (prefs.disabledTools.includes(item.tool) ||
                    (!prefs.browser && item.tool.startsWith("nav_"))
                      ? " · izin kapalı"
                      : ""),
                )
                .join(" → "),
            );
          })
        }
      >
        {ui("Çalıştırmadan adımları incele")}{" "}
      </button>
      <p>
        {ui(
          "Bir etkin akış ve son 30 sürüm saklanır. Adımları kaydetmek önceki ilerlemeyi sıfırlar. JSON eklentileri yalnızca aşağıdaki araçlara erişebilir. Eklenti kod çalıştıramaz. Yalnızca senin belirlediğin HTTPS ana sayfasını onayınla açabilir.",
        )}{" "}
      </p>
      <button
        onClick={() => {
          if (!recording) {
            if (!confirm(ui("Yeni kayıt için düzenleyici sıfırlansın mı?")))
              return;
            edit([{ tool: "question", when: "always" }], "Gösterilen akış");
          }
          record(!recording);
        }}
      >
        {recording ? ui("Gösterimi bitir") : ui("Araçları göstererek kaydet")}
      </button>
      {recording && (
        <div className="grid gap-2">
          {Object.entries(tools)
            .filter(
              ([key]) =>
                key !== "question" && !prefs.disabledTools.includes(key),
            )
            .map(([key, label]) => (
              <button
                disabled={steps.length >= 16}
                key={key}
                onClick={() =>
                  void run(async () => {
                    if (
                      !confirm(
                        label + " şimdi çalıştırılsın ve akışa eklensin mi?",
                      )
                    )
                      return;
                    await perform(key);
                    edit([
                      ...steps,
                      { tool: key as Step["tool"], when: "always" },
                    ]);
                  })
                }
              >
                {ui(label)}
              </button>
            ))}
        </div>
      )}
      <label>
        {ui("Eklenti içe aktar")}{" "}
        <input
          type="file"
          accept=".json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file)
              void run(async () => {
                if (file.size > 16384) throw "Dosya 16 KB sınırını aşıyor.";
                const imported = plugin.safeParse(
                  JSON.parse(await file.text()),
                );
                if (!imported.success)
                  throw "Eklenti biçimi ya da araç izni geçersiz.";
                grant([]);
                edit(imported.data.steps, imported.data.name);
              });
          }}
        />
      </label>
      <details>
        <summary>{ui("JSON biçimini göster")}</summary>
        <pre className="overflow-auto">
          {JSON.stringify({ name, steps }, null, 2)}
        </pre>
      </details>
      <label>
        {ui("Akış adı")}{" "}
        <input
          maxLength={64}
          value={name}
          onChange={(e) => edit(steps, e.target.value)}
        />
      </label>
      {steps.map((item, i) => (
        <div key={i} className="row gap-1">
          <strong
            style={{ color: state.index === i ? "var(--blue)" : "var(--mute)" }}
          >
            {i + 1}
          </strong>
          <select
            aria-label={"Eylem " + (i + 1)}
            value={item.tool}
            onChange={(e) =>
              replace(i, {
                tool: e.target.value as Step["tool"],
                when: "always",
              })
            }
          >
            {Object.entries(tools).map(([k, t]) => (
              <option key={k} value={k}>
                {ui(t)}
              </option>
            ))}
          </select>
          <select
            aria-label={"Koşul " + (i + 1)}
            value={item.when}
            disabled={item.tool === "question"}
            onChange={(e) =>
              replace(i, { when: e.target.value as Step["when"] })
            }
          >
            <option value="always">{ui("Her zaman")}</option>
            <option value="yes">{ui("Son yanıt evet")}</option>
            <option value="no">{ui("Son yanıt hayır")}</option>
          </select>
          <button
            type="button"
            disabled={!i}
            aria-label={ui("Yukarı taşı")}
            onClick={() => move(i, -1)}
          >
            <ArrowUp />
          </button>
          <button
            type="button"
            disabled={i === steps.length - 1}
            aria-label={ui("Aşağı taşı")}
            onClick={() => move(i, 1)}
          >
            <ArrowDown />
          </button>
          <button
            type="button"
            disabled={steps.length === 1}
            aria-label={ui("Adımı kaldır")}
            onClick={() => edit(steps.filter((_, j) => j !== i))}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      <div className="row">
        <button
          type="button"
          disabled={steps.length >= 16}
          onClick={() => edit([...steps, { tool: "calc", when: "always" }])}
        >
          {ui("Adım ekle")}{" "}
        </button>
        <button
          type="button"
          className="primary"
          onClick={() =>
            void run(async () => {
              if (
                !dirty &&
                state.index &&
                !confirm(ui("İlerleme sıfırlansın mı?"))
              )
                return;
              await save(create(state.plan));
              status("Kaydedildi.");
            })
          }
        >
          {dirty ? ui("Akışı kaydet") : ui("Başa dön")}
        </button>
      </div>
      <p>{ui("Bu oturum için araç izinleri")}</p>
      {(
        [
          "calc",
          "notepad",
          "explorer",
          "paint",
          "edge",
          "chrome",
          "site",
        ] as const
      )
        .filter(
          (t) =>
            !prefs.disabledTools.includes(t) && steps.some((s) => s.tool === t),
        )
        .map((t) => (
          <label key={t} className="flex items-center gap-2">
            <input
              style={{ width: 16 }}
              type="checkbox"
              checked={allowed.includes(t)}
              onChange={(e) =>
                grant(
                  e.target.checked
                    ? [...allowed, t]
                    : allowed.filter((a) => a !== t),
                )
              }
            />
            {ui(tools[t])}
          </label>
        ))}
      {!dirty &&
        (current ? (
          <>
            <strong>
              {state.index + 1} / {steps.length} · {ui(tools[current.tool])}
            </strong>
            {state.verify ? (
              <>
                <p>
                  {ui(
                    "Oturum açma veya doğrulama gerekiyorsa kontrol sende. Tamamladıktan sonra uygulamanın açıldığını doğrula. Kesinti olduysa adım otomatik tekrarlanmaz.",
                  )}{" "}
                </p>
                <div className="row">
                  <button
                    type="button"
                    onClick={() => void run(() => save(next(state)))}
                  >
                    {ui("Doğrula ve ilerle")}{" "}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      confirm(
                        ui("Önceki işlemin gerçekleşmediğini doğruladın mı?"),
                      ) && void run(() => save({ ...state, verify: false }))
                    }
                  >
                    {ui("Yeniden hazırla")}{" "}
                  </button>
                </div>
              </>
            ) : current.tool === "question" ? (
              <div className="row">
                {[true, false].map((v) => (
                  <button
                    type="button"
                    key={String(v)}
                    onClick={() => void run(() => save(next(state, v)))}
                  >
                    {v ? ui("Evet") : ui("Hayır")}
                  </button>
                ))}
              </div>
            ) : (
              <button
                type="button"
                disabled={!allowed.includes(current.tool)}
                onClick={() => void run(execute)}
              >
                {ui("Adımı onayla ve çalıştır")}{" "}
              </button>
            )}
          </>
        ) : (
          <p>{ui("Akış tamamlandı.")}</p>
        ))}
      <div role="status">{note}</div>
      <h3>{ui("Klasör önizlemesi")}</h3>
      <p>
        {ui(
          "Alt klasörlerle birlikte en fazla 20.000 öğe taranır. Taşıma için her dosyayı ayrıca onayla.",
        )}{" "}
      </p>
      <label>
        {ui("Yerel klasör yolu")}{" "}
        <input
          maxLength={512}
          value={folder}
          onChange={(e) => {
            path(e.target.value);
            display(undefined);
          }}
        />
      </label>
      <button
        type="button"
        disabled={!folder}
        onClick={() =>
          void run(async () =>
            display(await invoke<Plan>("file_plan", { folder })),
          )
        }
      >
        {ui("Düzenleme planı oluştur")}{" "}
      </button>
      {plan && (
        <>
          <p>
            {plan.rows.length} {ui("dosya ·")}{" "}
            {plan.rows.filter((r) => r.conflict).length} {ui("çakışma ·")}{" "}
            {plan.skipped} {ui("atlanan öğe")}{" "}
          </p>
          {[...new Set(plan.rows.map((r) => r.group))].map((group) => (
            <details key={group} open>
              <summary>{group}</summary>
              {plan.rows
                .filter((r) => r.group === group)
                .slice(0, limit)
                .map((r) => (
                  <div
                    key={r.original}
                    style={{ paddingLeft: 16, overflowWrap: "anywhere" }}
                  >
                    {r.conflict && <strong>{ui("Çakışma ·")} </strong>}
                    {r.original} → {r.group}/{r.name}
                    {!r.conflict && (
                      <button
                        type="button"
                        onClick={() =>
                          void run(async () => {
                            if (
                              !confirm(
                                r.original +
                                  " dosyası " +
                                  r.group +
                                  " klasörüne taşınsın mı?",
                              )
                            )
                              return;
                            await invoke("move_planned", {
                              folder,
                              selected: r,
                            });
                            display(
                              await invoke<Plan>("file_plan", { folder }),
                            );
                            status("Taşındı · " + r.name);
                          })
                        }
                      >
                        {ui("Taşı")}{" "}
                      </button>
                    )}
                  </div>
                ))}
              {plan.rows.filter((r) => r.group === group).length > limit && (
                <button type="button" onClick={() => more(limit + 100)}>
                  {ui("Daha fazla")}{" "}
                </button>
              )}
            </details>
          ))}
        </>
      )}
    </fieldset>
  );
}
