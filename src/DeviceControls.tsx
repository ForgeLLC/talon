import { ui } from "./locale";
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Preferences } from "./preferences";
import { tools } from "./flowState";
interface Props {
  p: Preferences;
  change: (value: Partial<Preferences>) => void;
}
export function DeviceControls({ p, change }: Props) {
  const [deviceMessage, deviceStatus] = useState("");
  const selectedMic = p.voice[p.voice.profile].device;
  useEffect(() => {
    const media = navigator.mediaDevices;
    let current = 0;
    const refresh = async () => {
      const ticket = ++current;
      const notes: string[] = [];
      if (selectedMic) {
        try {
          const inputs = (await media.enumerateDevices()).filter(
            (device) => device.kind === "audioinput",
          );
          notes.push(
            inputs.some((d) => d.deviceId === selectedMic)
              ? "Seçilen mikrofon bağlı."
              : "Mikrofon kimliği doğrulanamadı. Mikrofon bölümünden yeniden seç.",
          );
        } catch {
          notes.push("Mikrofon listesi okunamadı.");
        }
      }
      if (p.captureEnabled && p.screen.source) {
        const sources = await invoke<{ key: string }[]>("sources").catch(
          () => [],
        );
        notes.push(
          sources.some((item) => item.key === p.screen.source)
            ? "Seçilen ekran kaynağı mevcut."
            : "Ekran kaynağı doğrulanamadı. Ekran bölümünden yeniden seç.",
        );
      }
      if (ticket === current) deviceStatus(notes.join(" "));
    };
    void refresh();
    media?.addEventListener("devicechange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      current++;
      media?.removeEventListener("devicechange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [selectedMic, p.captureEnabled, p.screen.source]);
  const [notification, tell] = useState("");
  const [active, show] = useState(""),
    [minutes, duration] = useState(25),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    void invoke<string>("shortcut_ready")
      .then(show)
      .catch(() => show("Kullanılamıyor"));
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const [key, ...mods] = (
    p.hotkey || ["Ctrl+Alt+Space", "Ctrl+Shift+Space", "Ctrl+Alt+T"][p.shortcut]
  )
    .split("+")
    .reverse();
  const modifier = mods.reverse().join("+");
  const left = Math.ceil((p.focus - now) / 1000);
  return (
    <>
      <label>
        {ui("Dock genişliği ·")} {p.width} {ui("px")}{" "}
        <input
          type="range"
          min={590}
          max={900}
          step={2}
          value={p.width}
          onChange={(e) => change({ width: e.target.valueAsNumber })}
        />
      </label>
      <div className="voiceGrid">
        <label>
          {ui("Mikrofon kısayolu")}{" "}
          <select
            value={modifier}
            onChange={(e) => change({ hotkey: e.target.value + "+" + key })}
          >
            {["Ctrl+Alt", "Ctrl+Shift", "Alt+Shift", "Ctrl+Alt+Shift"].map(
              (v) => (
                <option key={v}>{v}</option>
              ),
            )}
          </select>
        </label>
        <label>
          {ui("Tuş")}{" "}
          <select
            value={key}
            onChange={(e) =>
              change({ hotkey: modifier + "+" + e.target.value })
            }
          >
            {["Space", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].map((v) => (
              <option key={v} value={v}>
                {v === "Space" ? ui("Boşluk") : v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        {ui("Etkin kısayol ·")} {active || ui("Atanmadı")}
        {ui(". Çakışırsa mevcut kısayol korunur.")}{" "}
      </p>
      {deviceMessage && <p role="status">{deviceMessage}</p>}
      <h3>{ui("Odak süresi")}</h3>
      <label>
        {ui("Görev")}{" "}
        <input
          maxLength={80}
          value={p.focusTask}
          onChange={(e) => change({ focusTask: e.target.value })}
        />
      </label>
      {left <= 0 && (
        <label>
          {ui("Süre ·")} {minutes} {ui("dakika")}{" "}
          <input
            type="range"
            min="5"
            max="120"
            step="5"
            value={minutes}
            onChange={(e) => duration(e.target.valueAsNumber)}
          />
        </label>
      )}
      <button
        onClick={() =>
          change({ focus: left > 0 ? 0 : Date.now() + minutes * 60000 })
        }
      >
        {left > 0
          ? "Bitir · " + Math.floor(left / 60) + " dk " + (left % 60) + " sn"
          : minutes + " dakika odaklan"}
      </button>
      <p>
        {ui(
          "Kaydettiğinde Talon sesli yanıtları ve profil önerilerini sınırlar. Windows bildirimlerini ayrıca yönetebilirsin.",
        )}{" "}
      </p>
      <button
        onClick={() =>
          void invoke("focus_system", { end: left > 0 ? p.focus : 0 })
            .then(() =>
              tell(
                left > 0
                  ? "Windows odağı başladı."
                  : "Talon’un açtığı Windows odağı sona erdi.",
              ),
            )
            .catch((e) => tell(String(e)))
        }
      >
        {left > 0
          ? ui("Windows odağını da başlat")
          : ui("Talon’un Windows odağını bitir")}
      </button>
      <p role="status">{notification}</p>
      <button
        onClick={() =>
          void invoke("focus_settings").catch((e) => tell(String(e)))
        }
      >
        {ui("Windows odak ayarlarını aç")}{" "}
      </button>
    </>
  );
}
export function ToolControls({ p, change }: Props) {
  return (
    <>
      <h3>{ui("Uygulama ve eklenti izinleri")}</h3>
      <p>
        {ui(
          "Kapalı araçlar çubuk, sesli kısayol ve iş akışlarında engellenir. Eklentiler her çalıştırmada ayrıca onay ister.",
        )}{" "}
      </p>
      {Object.entries(tools)
        .filter(([name]) => name !== "question")
        .map(([name, label]) => (
          <label key={name} className="setting">
            {ui(label)}
            <input
              type="checkbox"
              checked={!p.disabledTools.includes(name)}
              onChange={(e) =>
                change({
                  disabledTools: e.target.checked
                    ? p.disabledTools.filter((s) => s !== name)
                    : [...p.disabledTools, name],
                })
              }
            />
          </label>
        ))}
      <label>
        {ui("Eklentinin açabileceği tek HTTPS ana sayfası")}{" "}
        <input
          type="url"
          placeholder={ui("https://example.org")}
          value={p.allowedSite}
          onChange={(e) => change({ allowedSite: e.target.value })}
        />
      </label>
      <h3>{ui("Uygulama takma adları")}</h3>
      {p.apps.map((a, i) => (
        <div className="row gap-2" key={i}>
          <input
            aria-label={ui("Takma ad")}
            value={a.alias}
            maxLength={48}
            onChange={(e) =>
              change({
                apps: p.apps.map((v, j) =>
                  i === j ? { ...v, alias: e.target.value } : v,
                ),
              })
            }
          />
          <select
            aria-label={ui("Uygulama")}
            value={a.tool}
            onChange={(e) =>
              change({
                apps: p.apps.map((v, j) =>
                  i === j ? { ...v, tool: e.target.value as typeof a.tool } : v,
                ),
              })
            }
          >
            {Object.entries(tools)
              .filter(
                ([key]) =>
                  !key.startsWith("nav_") &&
                  !["question", "site"].includes(key),
              )
              .map(([key, name]) => (
                <option key={key} value={key}>
                  {ui(name)}
                </option>
              ))}
          </select>
          <button
            onClick={() => change({ apps: p.apps.filter((_, j) => j !== i) })}
          >
            {ui("Sil")}{" "}
          </button>
        </div>
      ))}
      <button
        disabled={p.apps.length >= 20}
        onClick={() =>
          change({ apps: [...p.apps, { alias: "", tool: "notepad" }] })
        }
      >
        {ui("Takma ad ekle")}{" "}
      </button>
    </>
  );
}
