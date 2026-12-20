import { ui } from "./locale";
import { useState } from "react";
import { tasks, parseRecords, report, fields, type Row } from "./records";
export default function Business() {
  const [kind, select] = useState(0),
    [files, set] = useState<File[]>([]),
    [query, change] = useState(""),
    [message, note] = useState(""),
    [data, show] = useState<Row[]>([]),
    [page, pickPage] = useState(0),
    [full, expand] = useState(false),
    [busy, wait] = useState(false);
  function reset() {
    show([]);
    pickPage(0);
    expand(false);
    note("");
  }
  async function run() {
    reset();
    wait(true);
    try {
      if (
        files.length !== (fields[kind][1] ? 2 : 1) ||
        Array.from(files).some((f) => !f || f.size > 3000000)
      )
        throw "Gösterilen sırayla dosya seç. Dosya sınırı 3 MB.";
      const raw = await Promise.all(files.map((f) => f.text()));
      const b = files[1] ? parseRecords(files[1].name, raw[1]) : [];
      const numeric =
        kind === 10
          ? b
              .filter((r) => ["sayı", "para"].includes(String(r.tür)))
              .map((r) => String(r.alan))
          : [];
      const a = parseRecords(files[0].name, raw[0], numeric);
      if ([5, 10].includes(kind) && a.length > 3) {
        const sample = report(kind, a.slice(0, 3), b ?? [], query);
        if (
          !confirm(
            "İlk üç kayıt · Tümünü işle?\n" +
              JSON.stringify(sample, null, 2).slice(0, 1400),
          )
        )
          return;
      }
      const result = report(kind, a, b ?? [], query);
      show(result);
      note(result.length + " sonuç · Kaynaklar değişmedi.");
    } catch (e) {
      note(
        typeof e === "string"
          ? e
          : "Alan adlarını, türleri ve dosya biçimini kontrol et.",
      );
    } finally {
      wait(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Talon-" + Date.now() + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <fieldset disabled={busy} className="grid gap-4 min-w-0">
      <h3>{ui("Yerel veri karşılaştırması")}</h3>
      <p>
        {ui(
          "JSON dizilerini veya UTF-8 CSV dosyalarını cihazında incele. CSV için virgül, noktalı virgül veya sekme kullan. Jira ve Notion için içe aktarım planı üretir. Uzak kayıtlar değiştirilmez.",
        )}{" "}
      </p>
      <label>
        {ui("İşlem")}{" "}
        <select
          value={kind}
          onChange={(e) => {
            select(Number(e.target.value));
            set([]);
            reset();
          }}
        >
          {tasks.map((k, i) => (
            <option key={k} value={i}>
              {ui(k)}
            </option>
          ))}
        </select>
      </label>
      {fields[kind].map(
        (f, i) =>
          f && (
            <label key={kind + "-" + i}>
              {ui("Dosya")} {i + 1} · {f}
              <input
                type="file"
                accept=".json,.csv"
                onChange={(e) => {
                  const list = files.slice(),
                    file = e.target.files?.[0];
                  if (file) list[i] = file;
                  else delete list[i];
                  set(list);
                  reset();
                }}
              />
            </label>
          ),
      )}
      {kind === 7 && (
        <label>
          {ui("Sipariş numarası")}{" "}
          <input
            value={query}
            onChange={(e) => {
              change(e.target.value);
              reset();
            }}
          />
        </label>
      )}
      <button className="primary" onClick={() => void run()}>
        {ui("Karşılaştır")}{" "}
      </button>
      <p role="status">{message}</p>
      {data.length > 0 && (
        <>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {JSON.stringify(
              data.slice(page * 50, full ? (page + 1) * 50 : 3),
              null,
              2,
            )}
          </pre>
          {full && data.length > 50 && (
            <div className="row">
              <button disabled={!page} onClick={() => pickPage(page - 1)}>
                {ui("Önceki")}{" "}
              </button>
              <span aria-live="polite">
                {page + 1} / {Math.ceil(data.length / 50)}
              </span>
              <button
                disabled={(page + 1) * 50 >= data.length}
                onClick={() => pickPage(page + 1)}
              >
                {ui("Sonraki")}{" "}
              </button>
            </div>
          )}
          {data.length > 3 && !full ? (
            <button onClick={() => expand(true)}>
              {ui("İlk üç sonucu inceledim · Devam et")}{" "}
            </button>
          ) : (
            <button onClick={download}>
              {ui("Tüm sonuçları JSON olarak kaydet")}
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}
