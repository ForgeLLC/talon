import { useState } from "react";
import type { z } from "zod";
import { files } from "./organizer";
export function Organizer({ tr, busy }: { tr: boolean; busy: boolean }) {
  const [view, set] = useState<z.infer<typeof files>>(),
    [waiting, wait] = useState(false),
    [notice, show] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  async function run(id?: string) {
    wait(true);
    set(undefined);
    show("");
    try {
      const result = await window.talon.request(
        id
          ? { type: "organize", action: "move", id }
          : { type: "organize", action: "pick" },
      );
      if (!result.ok || typeof result.value !== "string") {
        show(
          result.ok || result.error !== "cancelled"
            ? t(
                "Plan yenilenmeli. Python 3, klasör erişimi ve 500 dosya sınırını kontrol et. Taşıma kesildiyse önce hedefi kontrol et.",
                "Refresh the plan. Check Python 3, folder access and the 500 file limit. Check the destination after interruption.",
              )
            : t("İptal edildi.", "Cancelled."),
        );
        return;
      }
      if (id) show(t("Taşındı · ", "Moved · ") + result.value);
      else set(files.parse(JSON.parse(result.value)));
    } catch {
      show(t("Klasörü yeniden seç.", "Select the folder again."));
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <h3>{t("Dosya düzeni", "File organization")}</h3>
      <p>
        {t(
          "Alt klasörler dahil en fazla 500 dosya. Her taşıma için yeniden önizle.",
          "Up to 500 files including subfolders. Preview again after each move.",
        )}
      </p>
      <button disabled={busy || waiting} onClick={() => void run()}>
        {t("Klasör seç ve önizle", "Choose folder and preview")}
      </button>
      <div role="status">{waiting ? t("Bekleniyor…", "Working…") : notice}</div>
      {view && (
        <>
          <p>
            {view.folder} · {view.items.length} {t("öneri", "suggestions")} ·{" "}
            {view.skipped} {t("atlandı", "skipped")}
          </p>
          {view.items.map((item) => (
            <p key={item.id} style={{ overflowWrap: "anywhere" }}>
              {item.source} → {item.target}{" "}
              <button
                disabled={busy || waiting || item.blocked}
                onClick={() => void run(item.id)}
              >
                {item.blocked ? t("Çakışma", "Conflict") : t("Taşı", "Move")}
              </button>
            </p>
          ))}
        </>
      )}
    </section>
  );
}
