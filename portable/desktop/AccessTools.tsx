import { roles } from "./access-request";
import { useState } from "react";
interface Control {
  id: string;
  role: string;
  name: string;
  actionable: boolean;
  writable: boolean;
}
interface View {
  app: string;
  title: string;
  items: Control[];
}
export function AccessTools({ tr, busy }: { tr: boolean; busy: boolean }) {
  const [view, update] = useState<View>(),
    [status, show] = useState(""),
    [working, work] = useState(false),
    [filter, search] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  const [role, pick] = useState<(typeof roles)[number]>("button"),
    [target, setTarget] = useState("");
  async function request(
    id?: string,
    action?: "locate" | "wait" | "reveal",
    text?: string,
  ) {
    work(true);
    update(undefined);
    search("");
    show(
      t(
        "Onaydan sonra hedef pencereye geç.",
        "Switch to your target after confirming.",
      ),
    );
    try {
      const r = await window.talon.request(
        action
          ? { type: "access", action, role, name: target }
          : id
            ? text
              ? { type: "access", action: "write", id, text }
              : { type: "access", action: "press", id }
            : { type: "access", action: "scan" },
      );
      if (!r.ok) {
        show(
          r.error === "ambiguous"
            ? t(
                "Aynı etikette birden fazla denetim var.",
                "Multiple controls share this label.",
              )
            : r.error === "cancelled"
              ? t("İptal edildi.", "Cancelled.")
              : r.error === "focus"
                ? t(
                    "Hedef pencereye geç ve tekrar dene.",
                    "Switch to another window and retry.",
                  )
                : r.error === "stale"
                  ? t(
                      "Hedef doğrulanamadı. Yeniden tara.",
                      "Target not verified. Scan again.",
                    )
                  : t(
                      "macOS erişilebilirlik iznini veya Linux AT-SPI ve python3-pyatspi kurulumunu kontrol et.",
                      "Check macOS Accessibility or Linux AT-SPI and python3-pyatspi.",
                    ),
        );
        return;
      }
      if (typeof r.value !== "string") throw Error();
      if (id || action) {
        show(r.value);
        return;
      }
      const data: View = JSON.parse(r.value);
      update(data);
      show(data.app + " · " + data.title + " · " + data.items.length);
    } catch {
      show(t("İşlem başarısız.", "Action failed."));
    } finally {
      work(false);
    }
  }
  return (
    <details>
      <summary>{t("Pencere denetimleri", "Window controls")}</summary>
      <small>
        {t(
          "Tarama yalnızca etiketleri okur. 60 saniye içinde boş alana yazmayı veya görünüm düğmesini onayla. Yazılan metin yerel olarak doğrulanır.",
          "Scans exclude values. Approve empty field entry or view buttons within 60 seconds. Writes are verified locally.",
        )}
      </small>
      <label>
        {t("Denetim rolü", "Control role")}
        <select
          disabled={busy || working}
          value={role}
          onChange={(e) => pick(roles[e.target.selectedIndex])}
        >
          {roles.map((r, i) => (
            <option key={r} value={r}>
              {tr
                ? [
                    "Düğme",
                    "Sekme",
                    "Grup",
                    "Menü",
                    "Alan",
                    "Onay kutusu",
                    "Bağlantı",
                  ][i]
                : r}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("Tam etiket", "Exact label")}
        <input
          value={target}
          autoComplete="off"
          maxLength={160}
          onChange={(e) => setTarget(e.target.value)}
        />
      </label>
      <nav>
        {(["locate", "wait", "reveal"] as const).map((action, i) => (
          <button
            key={action}
            disabled={busy || working || !target.trim()}
            onClick={() => void request(undefined, action)}
          >
            {
              (tr
                ? [
                    "Tıklamadan göster",
                    "Etkinleşmesini bekle · 8 sn",
                    "Hedefe kaydır",
                  ]
                : [
                    "Show without clicking",
                    "Wait until enabled · 8s",
                    "Scroll into view",
                  ])[i]
            }
          </button>
        ))}
      </nav>
      <nav>
        <button disabled={busy || working} onClick={() => void request()}>
          {t("Pencereyi tara", "Scan window")}
        </button>
        {working && (
          <button onClick={() => void window.talon.request({ type: "stop" })}>
            {t("Durdur", "Stop")}
          </button>
        )}
        {view && (
          <>
            <input
              aria-label={t("Denetim ara", "Search controls")}
              placeholder={t("Denetim ara", "Search controls")}
              value={filter}
              maxLength={120}
              onChange={(e) => search(e.target.value)}
            />
            <button
              onClick={() => {
                update(undefined);
                show("");
              }}
            >
              {t("Temizle", "Clear")}
            </button>
          </>
        )}
      </nav>
      <small role="status">{status}</small>
      {view && (
        <ul>
          {view.items
            .filter((item) =>
              item.name.toLowerCase().includes(filter.toLowerCase()),
            )
            .map((item) => (
              <li key={item.id}>
                <small>
                  {tr
                    ? (
                        {
                          button: "Düğme",
                          tab: "Sekme",
                          group: "Grup",
                          menu: "Menü",
                          field: "Alan",
                          check: "Onay kutusu",
                          link: "Bağlantı",
                        } as Record<string, string>
                      )[item.role]
                    : item.role}{" "}
                  ·{" "}
                </small>
                {item.writable ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = String(
                        new FormData(e.currentTarget).get("field") ?? "",
                      ).trim();
                      if (value) void request(item.id, undefined, value);
                    }}
                  >
                    <label>
                      {item.name}
                      <input
                        name="field"
                        required
                        maxLength={128}
                        autoComplete="off"
                        disabled={busy || working}
                      />
                    </label>
                    <button disabled={busy || working} type="submit">
                      {t("Boşsa yaz", "Write if empty")}
                    </button>
                  </form>
                ) : item.actionable ? (
                  <button
                    disabled={busy || working}
                    onClick={() => void request(item.id)}
                  >
                    {item.name}
                  </button>
                ) : (
                  item.name
                )}
              </li>
            ))}
        </ul>
      )}
    </details>
  );
}
