import { useEffect, useState } from "react";
import { z } from "zod";
import { reminders, type triggerRequest } from "./triggers";
import type { Routine } from "./flow";
export function TriggersPanel({
  items,
  busy,
  tr,
}: {
  items: Routine[];
  busy: boolean;
  tr: boolean;
}) {
  const available = items.filter(
    (r) => !r.pending && r.index < r.definition.steps.length,
  );
  const [saved, setSaved] = useState<z.infer<typeof reminders>>([]),
    [message, tell] = useState(""),
    [working, work] = useState(false),
    [selected, select] = useState(""),
    [title, setTitle] = useState(""),
    [time, at] = useState("09:00"),
    [ask, setAsk] = useState(true);
  const id = available.find((r) => r.id === selected)?.id ?? available[0]?.id;
  const disabled = working || busy;
  const t = (a: string, b: string) => (tr ? a : b);
  async function run(req: z.infer<typeof triggerRequest>) {
    work(true);
    tell("");
    try {
      const r = await window.talon.request(req);
      if (!r.ok || typeof r.value !== "string") {
        tell(
          !r.ok && r.error === "full"
            ? t(
                "En fazla 8 öneri ve izlenen klasörde 250 öğe.",
                "Limit of 8 reminders and 250 folder entries.",
              )
            : t(
                "İşlem durdu. Akışı ve klasörü kontrol et.",
                "Stopped. Check workflow and folder.",
              ),
        );
        return;
      }
      setSaved(reminders.parse(JSON.parse(r.value)));
    } catch {
      tell(t("Öneriler okunamadı.", "Could not load suggestions."));
    } finally {
      work(false);
    }
  }
  useEffect(() => {
    if (items.length) void run({ type: "trigger", action: "list" });
  }, [items]);
  if (!available.length) return null;
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !disabled)
          void run({ type: "trigger", action: "list" });
      }}
    >
      <summary>
        {t("Yerel öneriler", "Local reminders")} ·{" "}
        {saved.filter((item) => item.pending).length}
      </summary>
      <small>
        {t(
          "Her akış için tek öneri. Yeni seçim eskisinin yerini alır. Hiçbir adım kendiliğinden çalışmaz. Talon açıkken klasörün ilk düzeyi izlenir. En fazla 250 öğe.",
          "One reminder per workflow. New settings replace the previous reminder. No automatic execution. Only top-level files are watched while Talon is open. Limit 250 entries.",
        )}
      </small>
      <label>
        {t("İş akışı", "Workflow")}
        <select
          disabled={disabled}
          value={id}
          onChange={(e) => select(e.target.value)}
        >
          {available.map((r) => (
            <option key={r.id} value={r.id}>
              {r.definition.name}
            </option>
          ))}
        </select>
      </label>
      <nav>
        <input
          disabled={disabled}
          type="time"
          aria-label={t("Yerel saat", "Local time")}
          value={time}
          onChange={(e) => at(e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            disabled={disabled}
            checked={ask}
            onChange={(e) => setAsk(e.target.checked)}
          />
          {t("Kaçırılırsa sor", "Ask if missed")}
        </label>
        <button
          disabled={disabled || !time}
          onClick={() =>
            run({
              type: "trigger",
              action: "time",
              id,
              at: time,
              missed: ask ? "ask" : "skip",
            })
          }
        >
          {t("Her gün hatırlat", "Remind daily")}
        </button>
        <button
          disabled={disabled}
          onClick={() => run({ type: "trigger", action: "folder", id })}
        >
          {t("Yeni dosyada öner", "Suggest on new file")}
        </button>
        <button
          disabled={disabled}
          onClick={() => run({ type: "trigger", action: "list" })}
        >
          {t("Önerileri yenile", "Refresh reminders")}
        </button>
      </nav>
      <nav>
        <label>
          {t("Tam pencere başlığı", "Exact window title")}
          <input
            value={title}
            maxLength={140}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <button
          disabled={disabled || title.trim().length < 2}
          onClick={() => run({ type: "trigger", action: "window", id, title })}
        >
          {t("Pencere açılınca öner", "Suggest when window opens")}
        </button>
      </nav>
      <small role="status">{message}</small>
      {saved.map((item) => (
        <nav key={item.id}>
          <strong>
            {available.find((r) => r.id === item.id)?.definition.name}
          </strong>
          <small>
            {item.kind === "time"
              ? item.at
              : item.kind === "window"
                ? item.title
                : item.folder}
          </small>
          {item.pending && (
            <button
              disabled={disabled}
              onClick={() =>
                run({ type: "trigger", id: item.id, action: "ack" })
              }
            >
              {t("Öneriyi gördüm", "Dismiss reminder")}
            </button>
          )}
          <button
            disabled={disabled}
            onClick={() =>
              run({ type: "trigger", id: item.id, action: "remove" })
            }
          >
            {t("Öneriyi kapat", "Disable reminder")}
          </button>
        </nav>
      ))}
    </details>
  );
}
