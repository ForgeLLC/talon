import { useState } from "react";
import { spaces, type Space } from "./spaces";
export function SpacesPanel({ space, tr }: { space: Space; tr: boolean }) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [busy, work] = useState(false),
    [message, tell] = useState("");
  async function change(target: Space) {
    work(true);
    try {
      const r = await window.talon.request({ type: "space", target });
      if (!r.ok)
        tell(
          r.error === "cancelled"
            ? t("İptal edildi.", "Cancelled.")
            : t(
                "Etkin işi durdur ve yeniden dene.",
                "Stop the active task and try again.",
              ),
        );
    } catch {
      tell(t("Alan açılamadı.", "Could not open workspace."));
    } finally {
      work(false);
    }
  }
  return (
    <>
      <h2>{t("Çalışma alanı", "Workspace")}</h2>
      <small>
        {t(
          "Her alanın ayarları, anahtarları, hafızası, geçmişi ve görevleri ayrıdır. Whisper Base ortak kullanılır. Alan değiştirmek Talon’u yeniden başlatır. Çevrimdışı kilit açık kalır.",
          "Each workspace has separate settings, keys, memory, history and tasks. Whisper Base is shared. Switching restarts Talon and keeps an active offline lock.",
        )}
      </small>
      <nav>
        {spaces.options.map((s, i) => (
          <button
            key={s}
            aria-pressed={s === space}
            disabled={busy || s === space}
            onClick={() => change(s)}
          >
            {
              (tr
                ? ["Kişisel", "İş", "Eğitim"]
                : ["Personal", "Work", "Study"])[i]
            }
          </button>
        ))}
      </nav>
      <small role="status">{message}</small>
    </>
  );
}
