import { useEffect, useState } from "react";
import type { z } from "zod";
import { barView, type barRequest } from "./bar";
export function BarPanel({
  tr,
  busy,
  display,
}: {
  tr: boolean;
  busy: boolean;
  display?: number;
}) {
  const [info, set] = useState<z.infer<typeof barView>>(),
    [error, show] = useState(false),
    [pending, wait] = useState(false);
  const t = (a: string, b: string) => (tr ? a : b);
  async function run(req: z.infer<typeof barRequest>) {
    wait(true);
    try {
      const result = await window.talon.request(req);
      if (!result.ok || typeof result.value !== "string") throw Error();
      set(barView.parse(JSON.parse(result.value)));
      show(false);
    } catch {
      show(true);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run({ type: "bar", action: "status" });
  }, []);
  useEffect(() => {
    if (!info?.until) return;
    const timer = setTimeout(
      () => set({ ...info, until: 0 }),
      Math.max(0, info.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [info]);
  return (
    <fieldset disabled={busy || pending}>
      <legend>{t("Çubuk ve odak", "Bar and focus")}</legend>
      <nav>
        <button onClick={() => run({ type: "bar", action: "locate", display })}>
          {t("Seçilen ekrana taşı", "Move to selected display")}
        </button>
        <button
          aria-pressed={info?.shortcut ?? false}
          onClick={() =>
            run({
              type: "bar",
              action: info?.shortcut ? "disable" : "shortcut",
            })
          }
        >
          {t("Çubuğa dön", "Recall bar")} · Ctrl/Cmd + Shift + Space
        </button>
      </nav>
      <p>
        {t(
          "Odak süresince Talon rutin bildirimlerini sessize alır. Sistem bildirimlerini ayarlardan yönet.",
          "Focus silences Talon routine reminders. Manage system notifications in settings.",
        )}
      </p>
      <nav>
        {([15, 25, 50, 0] as const).map((minutes) => (
          <button
            key={minutes}
            onClick={() => run({ type: "bar", action: "focus", minutes })}
          >
            {minutes ? minutes + t(" dk", " min") : t("Bitir", "End")}
          </button>
        ))}
        <button onClick={() => run({ type: "bar", action: "settings" })}>
          {t("Bildirim ayarları", "Notification settings")}
        </button>
      </nav>
      <p role="status">
        {error
          ? t(
              "İstek iptal edildi, kısayol dolu veya sistem aracı kullanılamıyor.",
              "Cancelled, shortcut taken or settings unavailable.",
            )
          : info?.until
            ? t("Bitiş · ", "Ends · ") +
              new Date(info.until).toLocaleTimeString()
            : t("Odak kapalı", "Focus off")}
      </p>
    </fieldset>
  );
}
