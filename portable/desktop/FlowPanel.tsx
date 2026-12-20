import { TriggersPanel } from "./triggers-panel";
import { useState, useEffect } from "react";
import { ArrowUp, ArrowDown, Trash2, Plus } from "lucide-react";
import {
  actions,
  branches,
  plan,
  response,
  type FlowRequest,
  type Routine,
  type Step,
} from "./flow";
const blank: Step = { action: "system", when: "always", prompt: "" };
export function FlowPanel({ tr, busy }: { tr: boolean; busy: boolean }) {
  const t = (a: string, b: string) => (tr ? a : b);
  const [items, setItems] = useState<Routine[]>([]),
    [name, setName] = useState(""),
    [previous, base] = useState<string>(),
    [steps, setSteps] = useState<Step[]>([blank]),
    [working, work] = useState(false),
    [message, tell] = useState("");
  const blocked = busy || working;
  const label = (a: Step["action"]) =>
    (tr
      ? [
          "Soru",
          "Sistem bilgisi",
          "Hesap makinesi",
          "Metin editörü",
          "Belge",
          "1 saniye bekle",
          "HTTPS sayfası aç",
          "Sayfayı oku",
          "Bağlantıları listele",
          "Formu incele",
          "Görüşme durumunu oku",
          "Tabloyu incele",
          "Yerel OCR",
          "Pencereler",
          "Ses aygıtları",
          "Yazıcılar",
          "Uygulamalar",
          "Başlangıç",
          "Kaynak kullanımı",
          "Diskler",
          "Aygıtlar",
          "Yeniden başlatma hazırlığı",
          "Bluetooth ayarları",
          "Ekran ayarları",
          "Ses ayarları",
          "Ağ ayarları",
          "Klavye ayarları",
          "Çizim uygulaması",
          "Dosya yöneticisi",
          "Chrome",
          "Edge",
        ]
      : [
          "Question",
          "System info",
          "Calculator",
          "Text editor",
          "Document",
          "Wait 1 second",
          "Open HTTPS page",
          "Read page",
          "List links",
          "Review form",
          "Meeting status",
          "Inspect table",
          "Local OCR",
          "Windows",
          "Audio devices",
          "Printers",
          "Applications",
          "Startup",
          "Resources",
          "Disks",
          "Devices",
          "Restart readiness",
          "Bluetooth settings",
          "Display settings",
          "Audio settings",
          "Network settings",
          "Keyboard settings",
          "Drawing app",
          "File manager",
          "Chrome",
          "Edge",
        ])[actions.indexOf(a)];
  const branch = (a: Step["when"]) =>
    (tr
      ? ["Her zaman", "Evet ise", "Hayır ise"]
      : ["Always", "If yes", "If no"])[branches.indexOf(a)];
  const valid = plan.safeParse({ name, steps });
  async function send(req: FlowRequest) {
    work(true);
    tell("");
    try {
      const reply = await window.talon.request(req);
      if (!reply.ok || typeof reply.value !== "string") {
        tell(
          !reply.ok && reply.error === "full"
            ? t(
                "20 iş akışı sınırına ulaşıldı.",
                "Limit of 20 workflows reached.",
              )
            : t(
                "İşlem durdu. Devam etmeden önce kayıtları yenile.",
                "Stopped. Refresh saved workflows before continuing.",
              ),
        );
        return;
      }
      const data = response.parse(JSON.parse(reply.value));
      setItems(data.items);
      tell(data.message);
      if (req.action === "save") {
        base(undefined);
        setName("");
        setSteps([blank]);
      }
    } catch {
      tell(t("Kayıtlar okunamadı.", "Could not read workflows."));
    } finally {
      work(false);
    }
  }
  useEffect(() => {
    void send({ type: "flow", action: "list" });
  }, []);
  function move(i: number, j: number) {
    const next = steps.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setSteps(next);
  }
  return (
    <>
      <nav>
        <button
          disabled={blocked}
          onClick={() => send({ type: "flow", action: "list" })}
        >
          {t("Kayıtları yenile", "Refresh workflows")}
        </button>
        {working && (
          <button onClick={() => void window.talon.request({ type: "stop" })}>
            {t("Durdur", "Stop")}
          </button>
        )}
        <span role="status">
          {working ? t("İşleniyor…", "Working…") : message}
        </span>
      </nav>
      <TriggersPanel tr={tr} items={items} busy={blocked} />
      {items.map((item) => {
        const { id, index, definition } = item,
          prior = items.find((i) => i.id === item.previous),
          current = definition.steps[index],
          command = { type: "flow" as const, id, index };
        return (
          <details key={id}>
            <summary>
              {definition.name} · v{item.revision} · {index}/
              {definition.steps.length} ·{" "}
              {current
                ? item.pending
                  ? t("Doğrulama gerekli", "Verify result")
                  : label(current.action)
                : t("Tamamlandı", "Completed")}
            </summary>
            {prior && (
              <details>
                <summary>
                  {t("Sürümleri karşılaştır", "Compare versions")} ·{" "}
                  {prior.definition.name} v{prior.revision}
                </summary>
                <button
                  disabled={blocked || prior.pending}
                  onClick={() =>
                    send({
                      type: "flow",
                      action: "save",
                      definition: prior.definition,
                    })
                  }
                >
                  {t(
                    "Önceki sürümü ayrı kopya olarak aç",
                    "Open previous revision as a separate copy",
                  )}
                </button>
                {Array.from(
                  {
                    length: Math.max(
                      prior.definition.steps.length,
                      definition.steps.length,
                    ),
                  },
                  (_, i) => {
                    const before = prior.definition.steps[i],
                      after = definition.steps[i];
                    const render = (step?: Step) =>
                      step
                        ? [label(step.action), step.when, step.prompt]
                            .filter(Boolean)
                            .join(" · ")
                        : "—";
                    return JSON.stringify(before) ===
                      JSON.stringify(after) ? null : (
                      <p key={i}>
                        {i + 1}. <del>{render(before)}</del> →{" "}
                        <ins>{render(after)}</ins>
                      </p>
                    );
                  },
                )}
              </details>
            )}
            <ol>
              {definition.steps.map((s, i) => (
                <li key={i} aria-current={i === index ? "step" : undefined}>
                  {i === index ? (
                    <strong>{t("Sıradaki", "Next")} · </strong>
                  ) : null}
                  {branch(s.when)} · {s.prompt || label(s.action)}
                </li>
              ))}
            </ol>
            <nav>
              {current &&
                (item.pending ? (
                  <>
                    <small>
                      {t(
                        "Bu adım uygulanmış olabilir. Sonucu kontrol et.",
                        "This step may have run. Check its result.",
                      )}
                    </small>
                    <button
                      disabled={blocked}
                      onClick={() => send({ ...command, action: "verify" })}
                    >
                      {t(
                        "Sonucu doğruladım, tekrar etme",
                        "Result verified, skip replay",
                      )}
                    </button>
                  </>
                ) : current.action === "question" ? (
                  <>
                    <strong>{current.prompt}</strong>
                    {[true, false].map((answer) => (
                      <button
                        disabled={blocked}
                        key={String(answer)}
                        onClick={() =>
                          send({ ...command, action: "answer", answer })
                        }
                      >
                        {answer ? t("Evet", "Yes") : t("Hayır", "No")}
                      </button>
                    ))}
                  </>
                ) : (
                  <button
                    className="primary"
                    disabled={blocked}
                    onClick={() => send({ ...command, action: "step" })}
                  >
                    {t("Adımı çalıştır", "Run step")} · {label(current.action)}
                  </button>
                ))}
              {!item.pending && (
                <button
                  disabled={blocked}
                  onClick={() => {
                    base(id);
                    setName(definition.name);
                    setSteps(definition.steps);
                  }}
                >
                  {t("Kopyasını düzenle", "Edit copy")}
                </button>
              )}
              <button
                disabled={blocked}
                onClick={() => {
                  if (
                    window.confirm(
                      t("Bu iş akışını kaldır?", "Remove this workflow?"),
                    )
                  )
                    void send({ ...command, action: "remove" });
                }}
              >
                {t("Kaldır", "Remove")}
              </button>
            </nav>
          </details>
        );
      })}
      <h3>
        {previous
          ? t("Yeni sürüm", "New version")
          : t("Yeni iş akışı", "New workflow")}
      </h3>
      {previous && (
        <button disabled={blocked} onClick={() => base(undefined)}>
          {t(
            "Bağımsız kopya olarak kaydetmek için ayır",
            "Detach to save as independent copy",
          )}
        </button>
      )}
      <small>
        {t(
          "Koşullu adımlar son sorunun yanıtını kullanır. Her adım ayrı çalışır.",
          "Conditional steps use the last answer. Run each step individually.",
        )}
      </small>
      <label>
        {t("Ad", "Name")}
        <input
          disabled={blocked}
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {steps.map((s, i) => {
        const change = (patch: Partial<Step>) =>
          setSteps(
            steps.map((step, k) => (k === i ? { ...step, ...patch } : step)),
          );
        const n = " " + (i + 1);
        return (
          <nav key={i}>
            <strong>{i + 1}</strong>
            <select
              aria-label={t("Adım", "Step") + n}
              value={s.action}
              disabled={blocked}
              onChange={(e) => {
                const action = actions[e.target.selectedIndex];
                change({
                  action,
                  prompt:
                    action === "question"
                      ? t("Devam edilsin mi?", "Continue?")
                      : "",
                  when: action === "question" ? "always" : s.when,
                });
              }}
            >
              {actions.map((a) => (
                <option key={a} value={a}>
                  {label(a)}
                </option>
              ))}
            </select>
            {s.action === "openPage" && (
              <label>
                {t(
                  "HTTPS adresi · gizli veri veya sorgu girme",
                  "HTTPS URL · omit secrets and query strings",
                )}
                <input
                  type="url"
                  autoComplete="off"
                  maxLength={140}
                  disabled={blocked}
                  value={s.prompt}
                  onChange={(e) => change({ prompt: e.target.value })}
                />
              </label>
            )}
            {s.action === "question" ? (
              <input
                aria-label={t("Soru", "Question") + n}
                disabled={blocked}
                maxLength={140}
                value={s.prompt}
                onChange={(e) => change({ prompt: e.target.value })}
              />
            ) : (
              <select
                aria-label={t("Koşul", "Condition") + n}
                disabled={blocked}
                value={s.when}
                onChange={(e) =>
                  change({ when: branches[e.target.selectedIndex] })
                }
              >
                {branches.map((b) => (
                  <option
                    key={b}
                    value={b}
                    disabled={
                      b !== "always" &&
                      !steps.slice(0, i).some((x) => x.action === "question")
                    }
                  >
                    {branch(b)}
                  </option>
                ))}
              </select>
            )}
            <button
              disabled={blocked || i === 0}
              aria-label={t("Yukarı taşı", "Move up") + n}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp />
            </button>
            <button
              disabled={blocked || i === steps.length - 1}
              aria-label={t("Aşağı taşı", "Move down") + n}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown />
            </button>
            <button
              disabled={blocked || steps.length === 1}
              aria-label={t("Adımı sil", "Delete step") + n}
              onClick={() => setSteps(steps.filter((_, k) => k !== i))}
            >
              <Trash2 />
            </button>
          </nav>
        );
      })}
      {name.trim() && !valid.success && (
        <small>
          {t(
            "Soru, HTTPS adresi ve koşul sırasını kontrol et.",
            "Check question text and branch order.",
          )}
        </small>
      )}
      <nav>
        <button
          disabled={blocked || steps.length >= 16}
          onClick={() => setSteps([...steps, blank])}
        >
          <Plus />
          {t("Adım ekle", "Add step")}
        </button>
        <button
          className="primary"
          disabled={blocked || !valid.success}
          onClick={() =>
            send({
              type: "flow",
              action: "save",
              previous,
              definition: { name, steps },
            })
          }
        >
          {t("İş akışını kaydet", "Save workflow")}
        </button>
      </nav>
    </>
  );
}
