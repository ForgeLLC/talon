import { ui } from "./locale";
import { askDock } from "./dockQuestion";
import { remainder, type DockJob, type useJobJournal } from "./jobJournal";
interface Props {
  journal: ReturnType<typeof useJobJournal>;
  draft: string;
  onDraft: (value: string) => void;
}
const labels = {
  active: "Etkin",
  queued: "Sırada",
  draft: "Taslak",
  paused: "Duraklatıldı",
  cancelled: "İptal edildi",
  done: "Tamamlandı",
  preview: "Önizleme",
  review: "Taslağa alındı",
};
export function JobJournal({ journal, draft, onDraft }: Props) {
  async function resume(row: DockJob, skip = false) {
    const next = remainder(row, skip);
    if (!next) return;
    if (
      row.status !== "queued" &&
      !(await askDock(
        "Son işlemi hedef uygulamada kontrol et. Aynı işlemi iki kez uygulama. Kalan talimatı düzenlemek için taslağa al?\n" +
          next,
      ))
    )
      return;
    if (
      draft.trim() &&
      draft !== next &&
      !(await askDock(ui("Mevcut taslağın yerine bu görevi getir?")))
    )
      return;
    journal.review(row);
    onDraft(next);
  }
  const rank = (j: DockJob) =>
    j.status === "active"
      ? 0
      : j.status === "queued"
        ? 1
        : j.status === "paused"
          ? 2
          : 3;
  return (
    <section
      aria-label={ui("Görev geçmişi")}
      style={{ overflowWrap: "anywhere" }}
    >
      <strong>
        {ui("Görevler ·")} {journal.queued} {ui("sırada")}
      </strong>{" "}
      {draft.trim() && (
        <button
          className="jobAction"
          onClick={() => {
            if (journal.queue(draft)) onDraft("");
          }}
        >
          {ui("Sıraya ekle")}{" "}
        </button>
      )}
      <div>
        {journal.persistent
          ? ui("Bu Windows hesabında şifreli")
          : ui("Yalnızca bu oturumda")}{" "}
        {ui("· Sıra elle başlatılır.")}{" "}
      </div>
      {journal.error && <div role="alert">{journal.error}</div>}
      {[...journal.rows]
        .sort(
          (a, b) =>
            rank(a) - rank(b) || (rank(a) === 1 ? a.at - b.at : b.at - a.at),
        )
        .map((row) => (
          <div
            key={row.id}
            style={{ borderTop: "1px solid var(--line)", paddingBlock: 8 }}
          >
            <strong>{ui(labels[row.status])}</strong> ·{" "}
            {new Date(row.at).toLocaleString("tr-TR", {
              dateStyle: "short",
              timeStyle: "short",
            })}
            <div>{row.text}</div>
            <div>
              {row.stage}{" "}
              {row.steps.length > 0 && (
                <span>
                  {row.completed} / {row.steps.length} ·{" "}
                  {row.inFlight ? ui("Sonucu belirsiz") : ui("Sıradaki")}{" "}
                  {row.steps[row.completed] ?? "—"}
                </span>
              )}
            </div>
            {["queued", "draft", "paused", "cancelled"].includes(row.status) &&
              remainder(row) && (
                <button
                  className="jobAction"
                  disabled={!!journal.active}
                  onClick={() => resume(row)}
                >
                  {row.inFlight
                    ? ui("Uygulanmadı · taslağa al")
                    : ui("Taslağa al")}
                </button>
              )}
            {row.inFlight &&
              row.status !== "active" &&
              row.status !== "review" &&
              remainder(row, true) && (
                <button
                  className="jobAction"
                  disabled={!!journal.active}
                  onClick={() => resume(row, true)}
                >
                  {ui("Uygulandı · sonrakini al")}{" "}
                </button>
              )}
            {row.status !== "active" && (
              <button
                className="jobAction"
                onClick={() => journal.remove(row.id)}
              >
                {ui("Kaydı kaldır")}{" "}
              </button>
            )}
          </div>
        ))}
    </section>
  );
}
