import { useState, useEffect, useRef } from "react";
import { z } from "zod";
import type { deviceRequest } from "./browser";
const rows = z
  .array(z.strictObject({ id: z.uuid(), title: z.string().max(240) }))
  .max(120);
export function BrowserDevices({ tr, busy }: { tr: boolean; busy: boolean }) {
  const [items, list] = useState<z.infer<typeof rows>>([]),
    [id, pick] = useState(""),
    [image, preview] = useState(""),
    [title, lock] = useState(""),
    [working, work] = useState(false),
    [message, tell] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  const active = useRef(true),
    stream = useRef<MediaStream | undefined>(undefined);
  const end = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = undefined;
  };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      end();
    };
  }, []);
  const disabled = busy || working;
  async function invoke(req: z.infer<typeof deviceRequest>) {
    const r = await window.talon.request(req);
    if (!r.ok || typeof r.value !== "string" || !active.current) throw Error();
    return r.value;
  }
  async function check(
    action:
      "audio" | "camera" | "list" | "preview" | "lock" | "unlock" | "status",
  ) {
    work(true);
    tell("");
    preview("");
    try {
      if (action === "audio" || action === "camera") {
        const camera = action === "camera";
        if (camera) await invoke({ type: "browserDevice", action: "camera" });
        const media = await navigator.mediaDevices.getUserMedia({
          audio: !camera,
          video: camera,
        });
        stream.current = media;
        if (!active.current) return;
        const track = media.getTracks()[0];
        if (!track || track.readyState !== "live" || !track.enabled)
          throw Error();
        const settings = track.getSettings();
        tell(
          track.label +
            " · " +
            (camera
              ? settings.width + " × " + settings.height
              : settings.sampleRate + " Hz"),
        );
      } else if (action === "list") {
        list([]);
        pick("");
        const entries = rows.parse(
          JSON.parse(await invoke({ type: "browserDevice", action })),
        );
        list(entries);
        pick(entries[0]?.id || "");
        if (!entries.length)
          tell(t("Pencere bulunamadı.", "No windows found."));
      } else if (action === "preview") {
        preview(await invoke({ type: "browserDevice", action, id }));
      } else {
        const name = await invoke(
          action === "lock"
            ? { type: "browserDevice", action, id }
            : { type: "browserDevice", action },
        );
        lock(name);
        if (action !== "status") {
          list([]);
          pick("");
        }
      }
    } catch {
      tell(
        t(
          "İzin veya hedef doğrulanamadı. Yenileyip yeniden dene.",
          "Permission or target not verified. Refresh and retry.",
        ),
      );
    } finally {
      end();
      work(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !disabled) void check("status");
        else if (!e.currentTarget.open) preview("");
      }}
    >
      <summary>
        {t(
          "Sunum penceresi ve aygıt testi",
          "Presentation window and device test",
        )}
      </summary>
      <small>
        {title
          ? t(
              "OCR ve görsel paylaşım yalnızca bu pencerede",
              "OCR and visual sharing limited to",
            ) +
            " · " +
            title
          : t(
              "OCR ve görsel paylaşım ekran seçimini kullanır.",
              "OCR and visual sharing use the display selection.",
            )}
      </small>
      <nav>
        {(["list", "unlock", "camera", "audio"] as const).map(
          (action, index) => (
            <button
              key={action}
              disabled={disabled}
              onClick={() => void check(action)}
            >
              {
                (tr
                  ? [
                      "Pencereler",
                      "Kilidi kaldır",
                      "Kamerayı dene",
                      "Mikrofonu dene",
                    ]
                  : [
                      "List windows",
                      "Unlock",
                      "Test camera",
                      "Test microphone",
                    ])[index]
              }
            </button>
          ),
        )}
      </nav>
      {items.length > 0 && (
        <>
          <select
            disabled={disabled}
            aria-label={t("Pencere", "Window")}
            value={id}
            onChange={(e) => {
              pick(e.target.value);
              preview("");
            }}
          >
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <button disabled={disabled} onClick={() => void check("preview")}>
            {t("Pencereyi önizle", "Preview window")}
          </button>
          {image && (
            <>
              <img
                src={"data:image/jpeg;base64," + image}
                alt={t("Pencere önizlemesi", "Window preview")}
              />
              <button disabled={disabled} onClick={() => void check("lock")}>
                {t("Yalnız bu pencereyi kullan", "Use only this window")}
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
