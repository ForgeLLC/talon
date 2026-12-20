import { ResearchLinks } from "./ResearchLinks";
import { Downloads } from "../../src/Downloads";
import { ReadingPanel } from "./ReadingPanel";
import { AssistPanel } from "./AssistPanel";
import { BarPanel } from "./BarPanel";
import { Organizer } from "./OrganizerPanel";
import { SystemTools } from "./SystemTools";
import { BrowserPanel } from "./BrowserPanel";
import { FlowPanel } from "./FlowPanel";
import { SpeechServices } from "./SpeechServices";
import { AnnotateTools } from "./AnnotateTools";
import { PersonalPanel } from "./PersonalPanel";
import { useEffect, useState } from "react";
import { Tabs } from "radix-ui";
import { z } from "zod";
import { setLanguage } from "../../src/locale";
import { Mail, Schedule } from "../../src/Connect";
import Business from "../../src/Business";
import Office from "../../src/Office";
import type { Profile } from "../../src/profile";
import type { Request } from "./shared";
import { AccessTools } from "./AccessTools";
import "./extra.css";
interface Props {
  install: (pack: "base" | "turbo") => Promise<void>;
  text: string;
  output: string;
  show: (value: string) => void;
  write: (value: string) => void;
  busy: boolean;
  tr: boolean;
  target: Profile;
  planModel?: string;
  visionModel?: string;
  visionUrl?: string;
  apiKey: string;
  display?: number;
  offline: boolean;
}
const frameSchema = z.strictObject({
  id: z.uuid(),
  image: z.string().base64().max(16000000),
});
export function ExtraTools({
  output,
  install,
  text,
  write,
  busy,
  tr,
  target,
  planModel,
  visionModel,
  visionUrl,
  apiKey,
  display,
  offline,
}: Props) {
  const [message, tell] = useState(""),
    [working, setWorking] = useState(false),
    [frame, review] = useState<z.infer<typeof frameSchema>>(),
    [plan, setPlan] = useState("");
  const t = (a: string, b: string) => (tr ? a : b);
  const request = window.talon.request;
  const disabled = busy || working;
  useEffect(() => {
    setLanguage(tr ? "tr" : "en");
  }, [tr]);
  useEffect(() => {
    review(undefined);
    setPlan("");
    tell("");
  }, [
    display,
    offline,
    target.url,
    target.model,
    planModel,
    visionModel,
    visionUrl,
  ]);
  useEffect(() => {
    if (!frame) return;
    const timer = setTimeout(() => review(undefined), 60000);
    return () => clearTimeout(timer);
  }, [frame]);
  async function run(req: Request) {
    setWorking(true);
    tell("");
    try {
      const r = await request(req);
      if (!r.ok) {
        const messages: Record<string, string> = {
          chromeBusy: t("Chrome kanalı meşgul.", "Chrome channel busy."),
          chromeFolder: t(
            "Uzantı klasörü açılamadı.",
            "Could not open extension folder.",
          ),
          setup: t(
            "Python 3.11+, venv ve PyPI bağlantısını kontrol et.",
            "Check Python 3.11+, venv and PyPI connectivity.",
          ),
          offline: t("Çevrimdışı kilit açık.", "Offline lock is on."),
          screen: t(
            "Ekran iznini kontrol et veya önizlemeyi yenile.",
            "Check screen permissions or refresh preview.",
          ),
          invalid: t(
            "Modeli, adresi ve komutu kontrol et.",
            "Check model, endpoint and input.",
          ),
          commands: t(
            "Plan desteklenen yerel adımlarla sınırlı.",
            "Only supported local steps can run.",
          ),
          chat: t(
            "Model erişimini ve görüntü desteğini kontrol et.",
            "Check model access and vision support.",
          ),
        };
        tell(
          messages[r.error] ||
            t(
              "İşlem durdu veya izin verilmedi.",
              "Action stopped or permission denied.",
            ),
        );
        return;
      }
      if (typeof r.value !== "string") return;
      if (
        req.type === "snapshot" ||
        (req.type === "assist" && ["crop", "redact"].includes(req.action))
      )
        review(frameSchema.parse(JSON.parse(r.value)));
      else if (req.type === "vision" && req.pointer) {
        const r1 = z
          .object({ id: z.uuid(), text: z.string() })
          .parse(JSON.parse(r.value));
        rating(r1.id);
        tell(r1.text);
      } else if (req.type === "plan") setPlan(r.value);
      else tell(r.value);
    } catch {
      tell(t("Yanıt okunamadı.", "Could not read response."));
    } finally {
      setWorking(false);
      if (req.type === "vision") review(undefined);
    }
  }
  const [rect, region] = useState({ x: 0, y: 0, w: 50, h: 50 });
  const [estimate, rating] = useState("");
  const profile = { target, key: apiKey, text };
  const names = tr
    ? [
        "Asistan",
        "Bilgisayar",
        "Chrome",
        "Belgeler",
        "İş verileri",
        "Posta",
        "Takvim",
        "Akışlar",
        "Ses hizmetleri",
        "Hafıza ve tanı",
        "Sistem",
        "Tarayıcı",
        "Dosyalar",
        "Çubuk",
        "Denetim",
        "İndirmeler",
      ]
    : [
        "Assistant",
        "Desktop",
        "Chrome",
        "Documents",
        "Business",
        "Mail",
        "Calendar",
        "Flows",
        "Speech services",
        "Memory & diagnostics",
        "System",
        "Browser",
        "Files",
        "Bar",
        "Controls",
        "Downloads",
      ];
  return (
    <details
      className="extraTools"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          window.dispatchEvent(new Event("talon-stop"));
          review(undefined);
          tell("");
          setPlan("");
        }
      }}
    >
      <summary>
        {t(
          "Çalışma alanı · Asistan, belgeler ve bağlantılar",
          "Workspace · Assistant, documents and connections",
        )}
      </summary>
      <Tabs.Root
        defaultValue="0"
        onValueChange={() => {
          tell("");
          setPlan("");
          review(undefined);
        }}
      >
        <Tabs.List aria-label="Talon">
          {names.map((name, i) => (
            <Tabs.Trigger value={String(i)} key={i}>
              {name}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="0">
          <ResearchLinks
            tr={tr}
            text={output}
            busy={disabled}
            offline={offline}
          />
          <small>
            {t(
              "Aşağıya bir istek yaz. Modeli “Modele sor” bölümünden seç.",
              "Type a request below. Choose a model in Ask a model.",
            )}{" "}
            · {planModel || target.model || t("Model seçilmedi", "No model")}
          </small>
          <nav>
            <button
              disabled={
                disabled || !text.trim() || !(planModel || target.model)
              }
              onClick={() => run({ type: "plan", ...profile })}
            >
              {t("Yerel adımları planla", "Plan local steps")}
            </button>
            <button
              disabled={disabled}
              onClick={() => run({ type: "snapshot", display })}
            >
              {t("Ekranı önizle", "Preview display")}
            </button>
          </nav>
          {plan && (
            <>
              <p>{plan}</p>
              <button
                disabled={disabled}
                onClick={() => {
                  void run({ type: "local", text: plan, preview: false });
                  setPlan("");
                }}
              >
                {t("Adımları onayla ve çalıştır", "Approve and run steps")}
              </button>
            </>
          )}
          {estimate && (
            <nav>
              {[true, false].map((correct) => (
                <button
                  key={String(correct)}
                  disabled={disabled}
                  onClick={() => {
                    void run({
                      type: "assist",
                      action: "rate",
                      id: estimate,
                      correct,
                    });
                    rating("");
                  }}
                >
                  {correct
                    ? t("Doğru hedef", "Correct target")
                    : t("Yanlış hedef", "Wrong target")}
                </button>
              ))}
            </nav>
          )}
          {frame && (
            <>
              <details>
                <summary>
                  {t("Kırp veya karart · yüzde", "Crop or redact · percent")}
                </summary>
                <nav>
                  {(["x", "y", "w", "h"] as const).map((k, i) => (
                    <label key={k}>
                      {
                        (tr
                          ? ["Sol", "Üst", "Genişlik", "Yükseklik"]
                          : ["Left", "Top", "Width", "Height"])[i]
                      }
                      <input
                        type="number"
                        min={i < 2 ? 0 : 1}
                        max={100}
                        value={rect[k]}
                        onChange={(e) =>
                          region({ ...rect, [k]: Number(e.target.value) })
                        }
                      />
                    </label>
                  ))}
                  {(["crop", "redact"] as const).map((action) => (
                    <button
                      key={action}
                      disabled={
                        disabled ||
                        rect.x + rect.w > 100 ||
                        rect.y + rect.h > 100
                      }
                      onClick={() =>
                        run({
                          type: "assist",
                          action,
                          id: frame.id,
                          rect: {
                            x: rect.x / 100,
                            y: rect.y / 100,
                            w: rect.w / 100,
                            h: rect.h / 100,
                          },
                        })
                      }
                    >
                      {action === "crop"
                        ? t("Kırp", "Crop")
                        : t("Karart", "Redact")}
                    </button>
                  ))}
                </nav>
              </details>
              <button
                disabled={
                  disabled || !text.trim() || !(visionModel || target.model)
                }
                onClick={() =>
                  run({
                    type: "vision",
                    ...profile,
                    frame: frame.id,
                    pointer: true,
                  })
                }
              >
                {t(
                  "Modelle ekranda göster · tıklamaz",
                  "Locate with model · no click",
                )}
              </button>
              <img
                alt={t("Yerel önizleme", "Local preview")}
                src={"data:image/jpeg;base64," + frame.image}
              />
              <small>
                {t("Tek kare · 60 saniye · ", "One frame · 60 seconds · ")}
                {visionUrl || target.url} · {visionModel || target.model}
              </small>
              <nav>
                <button
                  disabled={
                    disabled || !text.trim() || !(visionModel || target.model)
                  }
                  onClick={() =>
                    run({ type: "vision", ...profile, frame: frame.id })
                  }
                >
                  {t("Görüntüyü ve soruyu gönder", "Send image and question")}
                </button>
                <button
                  onClick={() => {
                    review(undefined);
                    void request({ type: "forgetFrame" });
                  }}
                >
                  {t("Vazgeç", "Discard")}
                </button>
              </nav>
            </>
          )}
        </Tabs.Content>
        <Tabs.Content value="1">
          <ReadingPanel display={display} tr={tr} disabled={disabled} />
          <AnnotateTools
            display={display}
            tr={tr}
            disabled={disabled}
            run={run}
          />
          <AccessTools tr={tr} busy={disabled} />
        </Tabs.Content>
        <Tabs.Content value="2">
          <small>
            {t(
              "chrome://extensions → Geliştirici modu → Paketlenmemiş öğe yükle. Talon uzantısında sekmeyi ve bağlantıyı seç.",
              "chrome://extensions → Developer mode → Load unpacked. Select the tab and link in Talon.",
            )}
          </small>
          <nav>
            {(["folder", "transfer", "cancel"] as const).map((action, i) => (
              <button
                key={action}
                disabled={disabled || (offline && i === 1)}
                onClick={() => run({ type: "chrome", action })}
              >
                {
                  (tr
                    ? ["Uzantı klasörü", "İndirme kodu", "Kodu iptal et"]
                    : ["Extension folder", "Download code", "Cancel code"])[i]
                }
              </button>
            ))}
          </nav>
        </Tabs.Content>
        <Tabs.Content value="3">
          <nav>
            <button
              disabled={disabled || offline}
              onClick={() => run({ type: "officeSetup" })}
            >
              {t("Belge araçlarını kur", "Install document tools")}
            </button>
            <small>Python 3.11+ · venv · PyPI</small>
          </nav>
          <Office
            pickSource={async (folder) => {
              const r = await request({ type: "pick", folder });
              if (!r.ok || typeof r.value !== "string") throw Error();
              return r.value;
            }}
          />
        </Tabs.Content>
        <Tabs.Content value="4">
          <Business />
        </Tabs.Content>
        <Tabs.Content value="5">
          <Mail />
        </Tabs.Content>
        <Tabs.Content value="6">
          <Schedule />
        </Tabs.Content>
        <Tabs.Content value="7">
          <FlowPanel tr={tr} busy={disabled} />
        </Tabs.Content>
        <Tabs.Content value="8">
          <SpeechServices
            tr={tr}
            busy={disabled}
            offline={offline}
            write={write}
          />
        </Tabs.Content>
        <Tabs.Content value="9">
          <PersonalPanel tr={tr} busy={disabled} write={write} text={text} />
        </Tabs.Content>
        <Tabs.Content value="10">
          <SystemTools tr={tr} busy={disabled} display={display} />
        </Tabs.Content>
        <Tabs.Content value="11">
          <BrowserPanel
            tr={tr}
            busy={disabled}
            offline={offline}
            write={write}
          />
        </Tabs.Content>
        <Tabs.Content value="12">
          <Organizer tr={tr} busy={disabled} />
        </Tabs.Content>
        <Tabs.Content value="13">
          <BarPanel tr={tr} busy={disabled} display={display} />
        </Tabs.Content>
        <Tabs.Content value="14">
          <AssistPanel tr={tr} busy={disabled} install={install} />
        </Tabs.Content>
        <Tabs.Content value="15">
          <Downloads />
        </Tabs.Content>
      </Tabs.Root>
      <div role="status">{working ? t("İşleniyor…", "Working…") : message}</div>
      {message && (
        <button onClick={() => write(message)}>
          {t("Taslağa aktar", "Copy to draft")}
        </button>
      )}
    </details>
  );
}
