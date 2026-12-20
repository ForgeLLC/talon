import { useState, useEffect } from "react";
import { systemView, type SystemRequest, type Row } from "./system";
interface Props {
  tr: boolean;
  busy: boolean;
  display?: number;
}
const groups = [
  ["windows", "Pencereler", "Windows"],
  ["bookmark", "Pencereyi anımsa", "Remember window"],
  ["returnWindow", "Pencereye dön", "Return to window"],
  ["packages", "Flatpak ve Snap", "Flatpak and Snap"],
  ["apps", "Uygulamalar", "Apps"],
  ["aliases", "Takma adlar", "App aliases"],
  ["open", "Belge aç", "Open file"],
  ["audio", "Ses", "Audio"],
  ["printers", "Yazıcılar", "Printers"],
  ["startup", "Başlangıç", "Startup"],
  ["resources", "Kaynaklar", "Resources"],
  ["disks", "Diskler", "Storage"],
  ["devices", "Aygıtlar", "Devices"],
  ["readiness", "Yeniden başlatma öncesi", "Before restart"],
] as const;
const moves = [
  ["focus", "Öne getir", "Focus"],
  ["minimize", "Simgeye küçült", "Minimize"],
  ["left", "Sol", "Left"],
  ["center", "Ortala", "Center"],
  ["right", "Sağ", "Right"],
  ["full", "Ekrana sığdır", "Fit"],
] as const;
const panels = [
  ["main", "Genel", "General"],
  ["bluetooth", "Bluetooth", "Bluetooth"],
  ["sound", "Ses", "Sound"],
  ["display", "Ekran", "Display"],
  ["network", "Ağ", "Network"],
  ["keyboard", "Klavye", "Keyboard"],
  ["printers", "Yazıcılar", "Printers"],
] as const;
export function SystemTools({ tr, busy, display }: Props) {
  const [working, work] = useState(false),
    [group, setGroup] = useState<string[]>([]),
    [alias, rename] = useState(""),
    [items, update] = useState<Row[]>([]),
    [message, tell] = useState(""),
    [query, filter] = useState(""),
    [panel, choose] = useState<SystemRequest["panel"]>("main"),
    [level, volume] = useState(30),
    [output, select] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  const disabled = working || busy;
  useEffect(() => {
    const reset = () => {
      update([]);
      setGroup([]);
      tell("");
      filter("");
      rename("");
      select("");
    };
    window.addEventListener("talon-lock", reset);
    return () => window.removeEventListener("talon-lock", reset);
  }, []);
  async function run(action: SystemRequest["action"], id?: string) {
    work(true);
    setGroup([]);
    tell(t("Bekleniyor…", "Waiting…"));
    try {
      const result = await window.talon.request({
        type: "system",
        action,
        ids: action === "tile" ? group : undefined,
        alias: action === "setAlias" ? alias.trim() : undefined,
        id,
        display,
        panel,
        level,
        output: output || undefined,
      });
      if (!result.ok) {
        if (result.error === "cancelled") {
          tell(t("İptal edildi.", "Cancelled."));
          return;
        }
        update([]);
        if (
          result.error === "alias" ||
          (action === "setAlias" && result.error === "invalid")
        )
          tell(
            t(
              "Benzersiz bir takma ad seç. Yerleşik komutlar ve noktalama kullanma. En çok 48 ad.",
              "Use a unique alias without reserved commands or punctuation. Limit 48 aliases.",
            ),
          );
        else if (result.error === "stale")
          tell(
            t(
              "Hedef değişti veya süresi doldu. Listeyi yenile.",
              "Target changed or expired. Refresh the list.",
            ),
          );
        else if (result.error === "verify")
          tell(
            t(
              "Sonuç doğrulanamadı. Tekrarlamadan önce kontrol et.",
              "Result unverified. Check before repeating.",
            ),
          );
        else
          tell(
            t(
              "İşlem doğrulanamadı. İzinleri ve sistem araçlarını kontrol et.",
              "Operation unverified. Check permissions and system tools.",
            ),
          );
        return;
      }
      if (typeof result.value !== "string") throw Error();
      const value = systemView.parse(JSON.parse(result.value));
      tell(value.message);
      update(value.items);
      filter("");
      select("");
    } catch {
      tell(t("Sistem aracı yanıt vermedi.", "System tool unavailable."));
    } finally {
      work(false);
    }
  }
  const sinks = items.filter((item) => item.kind === "sink");
  return (
    <div className="grid">
      <small>
        {t(
          "Hedefler 60 saniye geçerli. Yerleşim için ekranı Araçlar bölümünden seç.",
          "Targets expire after 60 seconds. Select a display in Tools before arranging windows.",
        )}
      </small>
      <nav>
        {groups
          .filter(
            ([key]) =>
              key !== "packages" || !navigator.platform.startsWith("Mac"),
          )
          .map(([key, a, b]) => (
            <button
              type="button"
              key={key}
              disabled={disabled}
              onClick={() => void run(key)}
            >
              {t(a, b)}
            </button>
          ))}
      </nav>
      <nav>
        <select
          disabled={disabled}
          aria-label={t("Ayar bölümü", "Settings page")}
          value={panel}
          onChange={(e) =>
            choose(panels.find((p) => p[0] === e.target.value)?.[0] ?? "main")
          }
        >
          {panels.map(([key, a, b]) => (
            <option key={key} value={key}>
              {t(a, b)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void run("settings")}
        >
          {t("Sistem ayarlarını aç", "Open system settings")}
        </button>
      </nav>
      {items.some((i) => i.kind === "window") && (
        <button
          disabled={disabled || group.length < 2}
          onClick={() => void run("tile")}
        >
          {t("Seçilenleri ekrana diz", "Tile on display")} · {group.length}/6
        </button>
      )}
      <div role="status">{message}</div>
      {items.length > 5 && (
        <input
          type="search"
          value={query}
          placeholder={t("Listede ara", "Filter list")}
          aria-label={t("Listede ara", "Filter list")}
          onChange={(e) => filter(e.target.value)}
        />
      )}
      {items.some((r) => r.kind === "app") && (
        <label>
          {t(
            "Takma ad · örnek: çizim. Yerel komutta ‘çizim aç’ yaz.",
            "Alias · for example sketch. Type ‘open sketch’ in local commands.",
          )}
          <input
            type="text"
            disabled={disabled}
            value={alias}
            maxLength={40}
            onChange={(event) => rename(event.target.value)}
          />
        </label>
      )}
      {sinks.length > 0 && (
        <nav>
          <label>
            {t("Ses düzeyi", "Volume")} · {level}%
            <input
              type="range"
              min="0"
              max="100"
              value={level}
              onChange={(e) => volume(e.target.valueAsNumber)}
            />
          </label>
          {items.some((s) => s.kind === "stream") && (
            <select
              aria-label={t("Ses çıkışı", "Audio output")}
              value={output}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">{t("Çıkış seç", "Select output")}</option>
              {sinks.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </nav>
      )}
      {items
        .filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
        .map((r) => (
          <div key={r.id}>
            {r.kind === "window" ? (
              <label>
                <input
                  type="checkbox"
                  checked={group.includes(r.id)}
                  disabled={
                    disabled || (!group.includes(r.id) && group.length >= 6)
                  }
                  onChange={(e) =>
                    setGroup(
                      e.target.checked
                        ? [...group, r.id]
                        : group.filter((id) => id !== r.id),
                    )
                  }
                />
                {group.includes(r.id) ? group.indexOf(r.id) + 1 + " · " : ""}
                {r.name}
              </label>
            ) : (
              <p dir="auto">{r.name}</p>
            )}
            <nav>
              {r.kind === "window" && !navigator.platform.startsWith("Mac") && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("pin", r.id)}
                >
                  {t("10 sn üstte tut", "Pin for 10s")}
                </button>
              )}
              {r.kind === "app" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("capability", r.id)}
                >
                  {t("Dosya desteği", "File support")}
                </button>
              )}
              {r.kind === "package" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("packageOpen", r.id)}
                >
                  {t("Aç", "Open")}
                </button>
              )}
              {r.kind === "usb" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("eject", r.id)}
                >
                  {t("USB çıkar", "Eject USB")}
                </button>
              )}
              {r.kind === "window" &&
                moves.map(([key, a, b]) => (
                  <button
                    key={key}
                    type="button"
                    disabled={disabled}
                    onClick={() => void run(key, r.id)}
                  >
                    {t(a, b)}
                  </button>
                ))}
              {r.kind === "device" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("selectOutput", r.id)}
                >
                  {t("Çıkış olarak seç", "Use as output")}
                </button>
              )}
              {r.kind === "app" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("launch", r.id)}
                >
                  {t("Aç", "Launch")}
                </button>
              )}
              {r.kind === "app" && (
                <button
                  type="button"
                  disabled={disabled || alias.trim().length < 2}
                  onClick={() => void run("setAlias", r.id)}
                >
                  {t("Takma ad ata", "Assign alias")}
                </button>
              )}
              {r.kind === "alias" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("removeAlias", r.id)}
                >
                  {t("Takma adı kaldır", "Remove alias")}
                </button>
              )}
              {r.kind === "job" && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("retry", r.id)}
                >
                  {t("Bekleyen işi sürdür", "Resume held print job")}
                </button>
              )}
              {(r.kind === "sink" || r.kind === "stream") && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void run("volume", r.id)}
                >
                  {t("Sesi ayarla", "Set volume")}
                </button>
              )}
              {r.kind === "stream" && (
                <button
                  type="button"
                  disabled={disabled || !output}
                  onClick={() => void run("route", r.id)}
                >
                  {t("Yönlendir", "Route")}
                </button>
              )}
            </nav>
          </div>
        ))}
    </div>
  );
}
