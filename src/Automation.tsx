import { ui } from "./locale";
import { library, type Entry } from "./namedRoutines";
import { useResourceGuard, keepModel, releaseModel } from "./resourceGuard";
import { pendingActions, resolveAction, type PendingAction } from "./outcomes";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { plugin, create, tools } from "./flowState";
import { variables, rangeFor, literal, revised, forbidden } from "./strategy";
interface Info {
  watches: [string, string, number, boolean, number | null, number | null][];
  revisions: { at: number; id: number; plan: string }[];
}
export default function Automation() {
  const [routines, fillRoutines] = useState<Entry[]>([]),
    [routineId, pickRoutine] = useState(0),
    [app, bindApp] = useState<{ key: string; name: string }>();
  const [template, renderTemplate] = useState(""),
    [values, setValues] = useState<string[]>([]);
  const [info, show] = useState<Info>(),
    [note, status] = useState(""),
    [kind, mode] = useState("time"),
    [value, change] = useState(""),
    [a, setA] = useState(""),
    [b, setB] = useState(""),
    [goal, target] = useState(1),
    [cmd, setCmd] = useState(""),
    [doc, setDoc] = useState("");
  const guard = useResourceGuard(),
    [reserve, minimum] = useState(1024),
    [skip, skipMissed] = useState(false);
  const [models, fill] = useState<string[]>([]),
    [model, pick] = useState(""),
    [heat, limit] = useState(80),
    [loading, setLoading] = useState(false);
  async function resources(action: string) {
    setLoading(true);
    try {
      if (action === "list") {
        const list = await invoke<string[]>("resource_action", {
          action,
          model: "",
        });
        fill(list);
        pick(list[0] ?? "");
        status(list.length + " yerel model.");
        return;
      }
      if (action === "temperature") {
        status(
          "ACPI bölgesi · " +
            (await invoke<number>("resource_action", { action, model: "" })) +
            " °C",
        );
        return;
      }
      status("");
      if (action === "load") await keepModel(model, heat, reserve);
      else await releaseModel(model);
    } catch (e) {
      status(String(e));
    } finally {
      setLoading(false);
    }
  }
  const [pending, keep] = useState<PendingAction[]>([]);
  useEffect(() => {
    void pendingActions()
      .then(keep)
      .catch(() => status("İşlem geçmişi okunamadı."));
  }, []);
  const load = () => invoke<Info>("routine_info").then(show);
  useEffect(() => {
    void load().catch(() => status("Kayıtlar okunamadı."));
  }, []);
  async function watch(type: string, id?: number) {
    try {
      const v =
        id !== undefined
          ? String(id)
          : type === "time"
            ? String(Math.floor(Date.parse(value) / 1000))
            : value.trim();
      const chosen = routines.find((r) => r.id === routineId);
      if (type === "appWindow" && !app) throw "Önce hedef uygulamayı seç.";
      await invoke("routine_watch", {
        kind: type === "time" && skip ? "skip" : type,
        value: type === "appWindow" ? app!.key + "|" + v : v,
        binding: chosen ? [chosen.id, chosen.version] : null,
      });
      await load();
      status(
        type === "off" || type === "remove"
          ? "İzleme kapatıldı."
          : "Hazır. Koşul oluştuğunda işlem için onay istenir.",
      );
    } catch (e) {
      status(String(e));
    }
  }
  const recipes =
    info?.revisions.flatMap((r) => {
      try {
        return [{ ...r, parsed: plugin.parse(JSON.parse(r.plan)) }];
      } catch {
        return [];
      }
    }) ?? [];
  return (
    <div className="grid gap-4 min-w-0">
      <p role="status">{note}</p>
      {pending.map((r) => (
        <div key={r.id}>
          <p>
            {r.kind} · {new Date(r.at * 1000).toLocaleString("tr-TR")}{" "}
            {ui("· Sonuç belirsiz")}{" "}
          </p>
          <button
            onClick={async () => {
              if (Date.now() - r.at * 1000 < 31000) {
                status("İşlem devam ediyor olabilir. En az 30 saniye bekle.");
                return;
              }
              if (
                confirm(
                  ui(
                    "Kaydı uygulamada kontrol ettin mi? Engel kaldırılır, işlem tekrarlanmaz.",
                  ),
                )
              ) {
                await resolveAction(r.id);
                keep(await pendingActions());
              }
            }}
          >
            {ui("Sonucu kontrol ettim")}{" "}
          </button>
        </div>
      ))}
      <details>
        <summary>{ui("Yerel model ve sıcaklık")}</summary>
        <p role="status">
          {guard.model} {guard.message}
        </p>
        {guard.model && (
          <button
            disabled={guard.busy}
            onClick={() => void releaseModel(guard.model)}
          >
            {ui("İzlemeyi durdur ve modeli çıkar")}{" "}
          </button>
        )}
        <fieldset className="grid gap-2" disabled={loading || !!guard.model}>
          <label>
            {ui("Boş RAM alt sınırı · MiB (0 kapatır)")}{" "}
            <input
              type="number"
              min={0}
              max={1048576}
              value={reserve}
              onChange={(e) => minimum(e.target.valueAsNumber)}
            />
          </label>
          <p>
            {ui(
              "Eşik aşılırsa yükleme en fazla 10 dakika bekler. Yüklemeden sonra eşik aşılırsa model bellekten çıkarılır.",
            )}{" "}
          </p>
          <button onClick={() => void resources("temperature")}>
            {ui("ACPI bölge sıcaklığını oku")}{" "}
          </button>
          <label>
            {ui("Model yükleme eşiği · °C (0 denetimi kapatır)")}{" "}
            <input
              type="number"
              min={0}
              max={110}
              value={heat}
              onChange={(e) => limit(Number(e.target.value))}
            />
          </label>
          <p>
            {ui(
              "Sensör işlemci sıcaklığından farklı olabilir. Ölçüm başarısızsa eşik açıkken yükleme yapılmaz.",
            )}{" "}
          </p>
          <button onClick={() => void resources("list")}>
            {ui("Ollama modellerini listele")}{" "}
          </button>
          {models.length > 0 && (
            <>
              <select
                aria-label={ui("Ollama modeli")}
                value={model}
                onChange={(e) => pick(e.target.value)}
              >
                {models.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <button onClick={() => void resources("load")}>
                {ui("10 dakika hazır tut")}{" "}
              </button>
              <button onClick={() => void resources("unload")}>
                {ui("Bellekten çıkar")}{" "}
              </button>
            </>
          )}
        </fieldset>
      </details>
      <h3>{ui("İş akışı hatırlatıcısı")}</h3>
      <p>
        {ui("Her çalışma alanında sekiz koşul izlenir. Her görev onay bekler.")}
      </p>
      <button
        onClick={() =>
          void library()
            .then((list) => {
              fillRoutines(list);
              pickRoutine(0);
            })
            .catch(() => status("Rutin kitaplığı açılamadı."))
        }
      >
        {ui("Kayıtlı rutinleri getir")}{" "}
      </button>
      <label>
        {ui("Koşul sağlandığında öner")}{" "}
        <select
          value={routineId}
          onChange={(e) => pickRoutine(Number(e.target.value))}
        >
          <option value={0}>{ui("Son kaydedilen akış")}</option>
          {routines.map((r) => (
            <option key={r.id} value={r.id}>
              {r.data.name} {ui("· v")}
              {r.version}
            </option>
          ))}
        </select>
      </label>
      {info?.watches.map(([type, val, id, ready, rid, revision]) => {
        const timed = ["time", "skip"].includes(type);
        const label = timed
          ? new Date(Number(val) * 1000).toLocaleString("tr-TR")
          : val;
        return (
          <div key={id} className="row">
            <span>
              {ready
                ? ui("Onay bekliyor")
                : timed && Number(val) * 1000 < Date.now()
                  ? ui("Süresi geçti")
                  : type === "window" || type === "appWindow"
                    ? ui("Pencere")
                    : type === "folder"
                      ? ui("Klasör")
                      : ui("Zaman")}{" "}
              · {ui(label)} ·{" "}
              {rid
                ? (routines.find((r) => r.id === rid)?.data.name ??
                    "Rutin " + rid) +
                  " · v" +
                  revision
                : ui("Son akış")}
            </span>
            <button
              aria-label={label + " koşulunu kaldır"}
              onClick={() => void watch("remove", id)}
            >
              {ui("Kaldır")}{" "}
            </button>
          </div>
        );
      })}
      <label>
        {ui("Koşul")}{" "}
        <select
          value={kind}
          onChange={(e) => {
            mode(e.target.value);
            change("");
          }}
        >
          <option value="time">{ui("Tarih ve saat")}</option>
          <option value="folder">{ui("Klasöre yeni dosya geldiğinde")}</option>
          <option value="appWindow">
            {ui("Belirli uygulama ve belge açıldığında")}{" "}
          </option>
          <option value="window">{ui("Pencere açıldığında")}</option>
        </select>
      </label>
      <label>
        {kind === "time"
          ? ui("Görev zamanı · Varsayılan olarak ilk açılışta sor")
          : kind === "folder"
            ? ui("Yerel klasör yolu · İki kontrolde sabit kalmalı")
            : ui("Pencere başlığında aranacak metin · Ekran izni gerekir")}
        <input
          type={kind === "time" ? "datetime-local" : "text"}
          value={value}
          maxLength={512}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {kind === "appWindow" && (
        <button
          onClick={() =>
            void invoke<{ name: string; key: string }>("app_identity")
              .then(bindApp)
              .catch(() => {
                bindApp(undefined);
                status("Hedef uygulamayı ve ekran iznini kontrol et.");
              })
          }
        >
          {app
            ? "Seçili uygulama · " + app.name
            : ui("Talon arkasındaki uygulamayı seç")}
        </button>
      )}
      <div className="row">
        {kind === "time" && (
          <label>
            <input
              type="checkbox"
              checked={skip}
              onChange={(e) => skipMissed(e.target.checked)}
            />
            {ui("Bir dakikadan fazla geciken görevi atla")}{" "}
          </label>
        )}
        <button onClick={() => void watch(kind)}>{ui("Koşulu kaydet")}</button>
        <button
          onClick={() =>
            confirm(ui("Bu çalışma alanındaki tüm koşullar kaldırılsın mı?")) &&
            void watch("off")
          }
        >
          {ui("Tüm koşulları kaldır")}{" "}
        </button>
      </div>
      <details>
        <summary>
          {ui("Akış sürümleri ·")} {recipes.length}
        </summary>
        {recipes.map((r, i) => (
          <div key={r.id}>
            {i > 0 && (
              <p>
                {ui("Son sürümden farklı adımlar ·")}{" "}
                {Array.from(
                  {
                    length: Math.max(
                      recipes[0].parsed.steps.length,
                      r.parsed.steps.length,
                    ),
                  },
                  (_, j) =>
                    JSON.stringify(recipes[0].parsed.steps[j]) !==
                    JSON.stringify(r.parsed.steps[j])
                      ? j + 1
                      : null,
                )
                  .filter(Boolean)
                  .join(", ") || ui("Yok")}
              </p>
            )}
            <p>
              {new Date(r.at * 1000).toLocaleString("tr-TR")} · {r.parsed.name}
            </p>
            <p>
              {r.parsed.steps
                .map((x) => tools[x.tool] + " (" + x.when + ")")
                .join(" → ")}
            </p>
            <button
              onClick={async () => {
                if (confirm(ui("Etkin akışın ilerlemesi sıfırlansın mı?")))
                  try {
                    await invoke("workflow_save", {
                      data: create({
                        ...r.parsed,
                        name: (
                          r.parsed.name.slice(0, 48) +
                          " · Kopya " +
                          r.id
                        ).slice(0, 64),
                      }),
                    });
                    await load();
                    status("İş akışlarında kopya açıldı.");
                  } catch {
                    status("Kopyalanamadı.");
                  }
              }}
            >
              {ui("Kopya olarak kullan")}{" "}
            </button>
          </div>
        ))}
      </details>
      <details>
        <summary>{ui("İki örnekten değişken bul")}</summary>
        <label>
          {ui("İlk örnek")}{" "}
          <input
            maxLength={512}
            value={a}
            onChange={(e) => {
              setA(e.target.value);
              renderTemplate("");
            }}
          />
        </label>
        <label>
          {ui("İkinci örnek")}{" "}
          <input
            maxLength={512}
            value={b}
            onChange={(e) => {
              setB(e.target.value);
              renderTemplate("");
            }}
          />
        </label>
        <button
          disabled={!a.trim() || !b.trim()}
          onClick={() => {
            try {
              const result = variables(a, b);
              renderTemplate(result);
              setValues(Array.from(result.matchAll(/\{alan\d+\}/gu), () => ""));
              status(result);
            } catch (e) {
              status(String(e));
            }
          }}
        >
          {ui("Şablonu çıkar")}{" "}
        </button>
        {template && (
          <div className="grid gap-2">
            <p>{template}</p>
            {values.map((v, i) => (
              <label key={i}>
                {ui("Alan")} {i + 1}
                <input
                  value={v}
                  maxLength={128}
                  onChange={(e) =>
                    setValues(
                      values.map((val, j) => (j === i ? e.target.value : val)),
                    )
                  }
                />
              </label>
            ))}
            <label>
              {ui("Önizleme")}{" "}
              <textarea
                readOnly
                onFocus={(e) => e.target.select()}
                value={template.replace(
                  /\{alan(\d+)\}/gu,
                  (m, i) => values[Number(i) - 1] || m,
                )}
              />
            </label>
          </div>
        )}
      </details>
      <details>
        <summary>{ui("PDF başarı koşulu")}</summary>
        <label>
          {ui("Beklenen sayfa sayısı")}{" "}
          <input
            type="number"
            min={1}
            value={goal}
            onChange={(e) => target(e.target.valueAsNumber)}
          />
        </label>
        <label>
          {ui("Çıktıyı denetle")}{" "}
          <input
            type="file"
            accept=".pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              e.target.value = "";
              try {
                if (f.size > 25_000_000) throw Error();
                const { PDFDocument } = await import("pdf-lib");
                const pdf = await PDFDocument.load(await f.arrayBuffer(), {
                  throwOnInvalidObject: true,
                });
                status(
                  (pdf.getPageCount() === goal
                    ? "Başarılı"
                    : "Koşul sağlanmadı") +
                    " · " +
                    pdf.getPageCount() +
                    " sayfa",
                );
              } catch {
                status("PDF okunamadı. Şifresiz ve en fazla 25 MB olmalı.");
              }
            }}
          />
        </label>
      </details>
      <details>
        <summary>{ui("Türkçe metin ve komut denemesi")}</summary>
        <label>
          {ui("Metin")}{" "}
          <textarea
            id="dictation-test"
            rows={6}
            maxLength={12000}
            value={doc}
            onChange={(e) => setDoc(e.target.value)}
          />
        </label>
        <label>
          {ui("Komut")}{" "}
          <input
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            maxLength={500}
          />
        </label>
        <p>
          {ui(
            "“İkinci paragraftan başlığın sonuna kadar seç”, “harf kodla Ankara Bursa Çanakkale” veya “tırnak içinde pencereyi kapat yaz”. Paragrafları boş satırla ayır.",
          )}{" "}
        </p>
        <button
          onClick={() => {
            try {
              const area = document.getElementById(
                "dictation-test",
              ) as HTMLTextAreaElement;
              const r = rangeFor(doc, cmd);
              if (r) {
                area.focus();
                area.setSelectionRange(r.start, r.end);
                return;
              }
              const l = literal(cmd);
              if (l !== undefined) setDoc((doc + l).slice(0, 12000));
              else
                status(
                  forbidden(cmd) ? "Olumsuz ifade · durduruldu" : revised(cmd),
                );
            } catch (e) {
              status(String(e));
            }
          }}
        >
          {ui("Yerel olarak dene")}{" "}
        </button>
      </details>
    </div>
  );
}
