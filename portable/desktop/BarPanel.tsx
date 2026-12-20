import { useEffect, useState, type KeyboardEvent } from "react";
import type { z } from "zod";
import { recallKeys, dockWidths, barView, type barRequest } from "./bar";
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
    [width, size] = useState<(typeof dockWidths)[number]>(820),
    [system, mute] = useState(false),
    [error, show] = useState(false),
    [pending, wait] = useState(false);
  const t = (a: string, b: string) => (tr ? a : b);
  async function run(req: z.infer<typeof barRequest>) {
    wait(true);
    try {
      const result = await window.talon.request(req);
      if (!result.ok || typeof result.value !== "string") throw Error();
      const next = barView.parse(JSON.parse(result.value));
      set(next);
      size(next.width);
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
  const movements = [
    ["left", "Sola", "Left", "ArrowLeft"],
    ["center", "Ortala", "Center", "C"],
    ["right", "Sağa", "Right", "ArrowRight"],
    ["top", "Yukarı", "Up", "ArrowUp"],
    ["bottom", "Aşağı", "Down", "ArrowDown"],
  ] as const;
  function shortcut(e: KeyboardEvent<HTMLFieldSetElement>) {
    if (
      busy ||
      pending ||
      e.repeat ||
      e.nativeEvent.isComposing ||
      !e.altKey ||
      !e.shiftKey ||
      e.ctrlKey ||
      e.metaKey
    )
      return;
    const move = movements.find(
      (i) => i[3].toLowerCase() === e.key.toLowerCase(),
    );
    const action =
      e.key === "Enter"
        ? "maximize"
        : e.key.toLowerCase() === "m"
          ? "minimize"
          : null;
    if (!move && !action) return;
    e.preventDefault();
    e.stopPropagation();
    if (move) void run({ type: "bar", action: "move", direction: move[0] });
    else if (action) void run({ type: "bar", action });
  }
  return (
    <fieldset onKeyDown={shortcut} disabled={busy || pending}>
      <legend>{t("Çubuk ve odak", "Bar and focus")}</legend>
      <small>
        {t(
          "Bu grupta Alt + Shift ile oklar, C, M veya Enter",
          "In this group use Alt + Shift with arrows, C, M or Enter",
        )}
      </small>
      <nav aria-label={t("Pencereyi düzenle", "Arrange window")}>
        {movements.map(([direction, local, en, key]) => (
          <button
            type="button"
            key={direction}
            aria-keyshortcuts={"Alt+Shift+" + key}
            title={"Alt + Shift + " + key}
            onClick={() => run({ type: "bar", action: "move", direction })}
          >
            {t(local, en)}
          </button>
        ))}
        <button
          type="button"
          aria-keyshortcuts="Alt+Shift+M"
          onClick={() => run({ type: "bar", action: "minimize" })}
        >
          {t("Simge durumuna küçült", "Minimize")}
        </button>
        <button
          type="button"
          aria-keyshortcuts="Alt+Shift+Enter"
          onClick={() => run({ type: "bar", action: "maximize" })}
        >
          {info?.maximized
            ? t("Geri yükle", "Restore")
            : t("Büyüt", "Maximize")}
        </button>
      </nav>
      <nav>
        <button onClick={() => run({ type: "bar", action: "locate", display })}>
          {t("Seçilen ekrana taşı", "Move to selected display")}
        </button>
        <label>
          {t("Panel genişliği", "Panel width")}
          <select
            value={width}
            onChange={(e) => size(dockWidths[e.target.selectedIndex])}
          >
            {dockWidths.map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </label>
        {(["top", "bottom"] as const).map((edge) => (
          <button
            key={edge}
            onClick={() =>
              run({ type: "bar", action: "layout", edge, width, display })
            }
          >
            {edge === "top"
              ? t("Üste yerleştir", "Dock top")
              : t("Alta yerleştir", "Dock bottom")}
          </button>
        ))}
      </nav>
      <nav>
        <label>
          {t("Kısayolu etkinleştir", "Enable shortcut")}
          <select
            value={info?.shortcut ? info.key : ""}
            onChange={(e) =>
              void run(
                e.target.selectedIndex
                  ? {
                      type: "bar",
                      action: "shortcut",
                      key: recallKeys[e.target.selectedIndex - 1],
                    }
                  : { type: "bar", action: "disable" },
              )
            }
          >
            <option value="">{t("Kapalı", "Off")}</option>
            {recallKeys.map((k) => (
              <option key={k} value={k}>
                Ctrl/Cmd + Shift + {k}
              </option>
            ))}
          </select>
        </label>
        <button
          aria-pressed={info?.shortcut ?? false}
          onClick={() =>
            run({
              type: "bar",
              action: info?.shortcut ? "disable" : "shortcut",
            })
          }
        >
          {t("Çubuğa dön", "Recall bar")} · {info?.key ?? "Space"}
        </button>
      </nav>
      <p>
        {t(
          "Odak süresince Talon rutin bildirimlerini sessize alır. Sistem bildirimlerini ayarlardan yönet.",
          "Focus silences Talon routine reminders. Manage system notifications in settings.",
        )}
      </p>
      <nav>
        {info?.gnome && (
          <label>
            <input
              type="checkbox"
              checked={system}
              onChange={(e) => mute(e.target.checked)}
            />
            {t("GNOME bildirimlerini de gizle", "Also hide GNOME banners")}
          </label>
        )}
        {([15, 25, 50, 0] as const).map((minutes) => (
          <button
            key={minutes}
            onClick={() =>
              run({ type: "bar", action: "focus", minutes, system })
            }
          >
            {minutes ? minutes + t(" dk", " min") : t("Bitir", "End")}
          </button>
        ))}
        <button onClick={() => run({ type: "bar", action: "settings" })}>
          {t("Bildirim ayarları", "Notification settings")}
        </button>
      </nav>
      {info?.restoreFailed && (
        <p role="alert">
          {t(
            "GNOME bildirim ayarını kontrol et.",
            "Check GNOME banner settings.",
          )}
        </p>
      )}
      {info?.system && info.until > 0 && (
        <small>{t("GNOME bildirimleri gizli", "GNOME banners hidden")}</small>
      )}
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
