import { ui } from "./locale";
import { BrainPanel } from "./BrainPanel";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import { profile, type Entry } from "./profile";
import type { Preferences } from "./preferences";
import { modeLabels, modeSchema } from "./operation";
import { kinds, decisionPrompt, decisions, type Question } from "./decision";
import { askBrain, availableBrains } from "./brainModel";
import { BrainMetrics } from "./BrainMetrics";
import { VisualBrain } from "./VisualBrain";
import { guided } from "./deskVoice";
import { literal } from "./strategy";
import { commands, normalize } from "./commands";

const app = z.object({
  key: z.string().regex(/^[a-f0-9]{16}$/),
  name: z.string().min(1).max(120),
});
interface ScopeProps {
  scope?: z.infer<typeof app>;
  bind: (value?: z.infer<typeof app>) => void;
}
export function AppScope({ scope, bind }: ScopeProps) {
  const [error, tell] = useState("");
  return (
    <>
      <p>
        {ui("Not kapsamı ·")} {scope?.name || ui("Tüm uygulamalar")}
      </p>
      <div className="row">
        <button
          onClick={async () => {
            try {
              bind(app.parse(await invoke("app_identity")));
              tell("");
            } catch {
              tell(
                "Uygulama belirlenemedi. Ekran iznini ve arkadaki pencereyi kontrol et.",
              );
            }
          }}
        >
          {ui("Arkadaki uygulamayı seç")}{" "}
        </button>
        {scope && (
          <button
            onClick={() => {
              bind();
              tell("");
            }}
          >
            {ui("Tüm uygulamalar")}{" "}
          </button>
        )}
      </div>
      <span role="status">{error}</span>
    </>
  );
}
const inventory = z.object({
  voice: z.boolean(),
  services: z
    .array(
      z.object({
        name: z.enum(["Ollama", "LM Studio"]),
        url: z.enum(["http://127.0.0.1:11434/v1", "http://127.0.0.1:1234/v1"]),
        models: z.array(z.string().max(150)).max(80),
        status: z.string().max(60),
      }),
    )
    .max(2),
});
const hints = {
  normal: "İzin verilen komutlar kendi onay kurallarıyla çalışır.",
  preview: "Desteklenen sesli adımları eylem göndermeden açıklar.",
  guide:
    "Hedefleri gösterir ve adımları açıklar. Masaüstünde değişiklik yapmaz.",
  background:
    "Pencereyi öne getirmeden yalnız uygun UI Automation düğmelerini ve boş metin alanlarını kullanır.",
  drive:
    "Hedef önizlemesinden sonra desteklenen denetimi ayrıca onayla etkinleştirebilirsin.",
};
interface Props {
  brainTab?: "plan" | "visual";
  p: Preferences;
  change: (diff: Partial<Preferences>) => void;
  profiles: Entry[];
  refresh: () => Promise<void>;
}
const lessons = [
  [
    "Bir komutu dene",
    "Aşağı kaydır",
    "Yalnızca komutun nasıl algılandığını göreceksin.",
  ],
  [
    "Dikte ile komutu ayır",
    "Tırnak içinde pencereyi kapat yaz",
    "Kapatma talimatı metne dönüşür.",
  ],
  [
    "İki adımı prova et",
    "Önce aşağı kaydır sonra yakınlaştır",
    "Uygulamadan önce sırayı ve kısayolları gör.",
  ],
];
function Coach() {
  const [i, go] = useState(0),
    [line, type] = useState(""),
    [hint, tell] = useState(""),
    [ok, pass] = useState(false);
  const lesson = lessons[i];
  function move(n: number) {
    go(n);
    type("");
    tell("");
    pass(false);
  }
  return (
    <details>
      <summary>
        {ui("Başlangıç rehberi ·")} {Math.min(i + 1, 3)} / 3
      </summary>
      {lesson ? (
        <>
          <p>
            {ui(lesson[0])} · {ui(lesson[2])}
          </p>
          <label>
            “{lesson[1]}
            {ui("” yaz")}{" "}
            <input
              maxLength={180}
              value={line}
              onChange={(e) => {
                type(e.target.value);
                pass(false);
              }}
            />
          </label>
          <div className="row">
            <button disabled={!i} onClick={() => move(i - 1)}>
              {ui("Geri")}{" "}
            </button>
            <button
              onClick={async () => {
                try {
                  const answer =
                    i === 0
                      ? commands[normalize(line)] === "down"
                        ? "Bir sayfa aşağı kaydırma tanındı."
                        : ""
                      : i === 1
                        ? literal(line)
                        : await guided(
                            "çalıştırmadan göster " + line,
                            false,
                            () => true,
                          );
                  if (!answer || normalize(line) !== normalize(lesson[1]))
                    throw Error();
                  pass(true);
                  tell(answer);
                } catch {
                  pass(false);
                  tell("Yukarıdaki örneği tekrar dene.");
                }
              }}
            >
              {ui("Komutu dene")}{" "}
            </button>
            <button onClick={() => move(i + 1)}>
              {ok ? ui("Devam") : ui("Atla")}
            </button>
          </div>
          <p role="status">{hint}</p>
        </>
      ) : (
        <>
          <p>
            {ui("Rehber sona erdi. Dock’ta “iş yükü” komutunu deneyebilirsin.")}
          </p>
          <button onClick={() => move(0)}>{ui("Yeniden başlat")}</button>
        </>
      )}
    </details>
  );
}
export function LocalLab({ brainTab, p, profiles, refresh, change }: Props) {
  const [found, show] = useState<z.infer<typeof inventory>>(),
    [busy, wait] = useState(false),
    [message, tell] = useState("");
  const [q, ask] = useState(""),
    [kind, pick] = useState<Question["kind"]>("predicate"),
    [choices, write] = useState(""),
    [model, select] = useState(""),
    [image, setImage] = useState("");
  const available = availableBrains(profiles, p);
  async function run(job: () => Promise<string>) {
    wait(true);
    tell("");
    try {
      tell(await job());
    } catch (e) {
      tell(
        typeof e === "string"
          ? e
          : "İşlem tamamlanamadı. Seçimi ve yanıt biçimini denetle.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset disabled={busy} className="grid gap-3 min-w-0">
      <h3>{ui("Çalışma kipi")}</h3>
      <label>
        {ui("Masaüstü kontrolü")}{" "}
        <select
          value={p.operation}
          onChange={(e) => {
            const operation = modeSchema.parse(e.target.value);
            if (
              operation !== "drive" ||
              confirm(ui("Onaylı hedef etkinleştirme açılsın mı?"))
            )
              change({ operation });
          }}
        >
          {modeSchema.options.map((key) => (
            <option value={key} key={key}>
              {ui(modeLabels[key])}
            </option>
          ))}
        </select>
      </label>
      <p>
        {ui(hints[p.operation])}{" "}
        {ui(
          "Kipi değiştirdikten sonra Kaydet’e bas. Tarayıcı uzantısı ve terminal araçlarının izinleri ayrıdır.",
        )}{" "}
      </p>
      <Coach />
      <label>
        {ui("Belge ve medya işlemlerinde sıcaklık sınırı")}{" "}
        <select
          value={p.documentHeat}
          onChange={(e) => change({ documentHeat: Number(e.target.value) })}
        >
          <option value={0}>{ui("Kapalı")}</option>
          {Array.from({ length: 13 }, (_, i) => 50 + i * 5).map((n) => (
            <option value={n} key={n}>
              {n} {ui("°C")}{" "}
            </option>
          ))}
        </select>
      </label>
      <p>
        {ui(
          "ACPI bölgesi bu değere ulaşırsa işlem başlamadan önce en fazla 10 dakika bekler. Sensör okunamazsa işlem durur. Çalışma sırasında eşik aşılırsa belge motorunun işlemci kullanımı sınırlandırılır. Beklemeyi iş yükünden iptal edebilirsin.",
        )}{" "}
      </p>
      <h3>{ui("Karar ve görüntü modelleri")}</h3>
      <BrainPanel
        startOpen={brainTab === "plan"}
        key={p.space + String(p.captureEnabled)}
        profiles={available}
      />
      <VisualBrain
        startOpen={brainTab === "visual"}
        key={p.space + String(p.captureEnabled) + String(p.offline)}
        profiles={available}
        p={p}
      />
      <BrainMetrics profiles={available} />
      <label>
        {ui("Bağımsız imleç modeli")}{" "}
        <select
          value={p.pointerModel}
          onChange={(e) => change({ pointerModel: e.target.value })}
        >
          <option value="">{ui("Yalnız elle seçim")}</option>
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <p>
        {ui(
          "Görsel destekli bir model seçip kaydet. Dock’ta “hedef seç” komutunu ver. Hedefi tarif edip kırpılmış görüntüyü onayla. Model yalnız konum önerir.",
        )}{" "}
      </p>
      <button
        onClick={() =>
          void run(async () => {
            show(inventory.parse(await invoke("local_services")));
            return "Yerel tarama tamamlandı.";
          })
        }
      >
        {ui("Ollama, LM Studio ve Whisper’ı denetle")}{" "}
      </button>
      {found && (
        <>
          <p>
            {ui("Whisper dosyaları ·")}{" "}
            {found.voice ? ui("Bulundu") : ui("Eksik")}
          </p>
          {found.services.map((s) => (
            <div className="grid gap-2" key={s.url}>
              <strong>
                {s.name} · {s.status}
              </strong>
              {s.models.map((m) => {
                const exists = profiles.some(
                  (item) => item.url === s.url && item.model === m,
                );
                return (
                  <button
                    key={m}
                    disabled={exists}
                    onClick={() =>
                      void run(async () => {
                        const config = profile.parse({
                          name: (s.name + " · " + m).slice(0, 60),
                          protocol: "compatible",
                          url: s.url,
                          model: m,
                        });
                        await invoke("save", { config, key: "" });
                        await refresh();
                        return "Profil kaydedildi. Model menüsünden görevini seç.";
                      })
                    }
                  >
                    {m} · {exists ? ui("Kayıtlı") : ui("Profil ekle")}
                  </button>
                );
              })}
            </div>
          ))}
        </>
      )}
      <details>
        <summary>{ui("Görsel karar · Çoklu soru")}</summary>
        <p>
          {ui(
            "Bir görsel seç. Sonuç ve modelin kendi güven tahmini gösterilir. Herhangi bir işlem tetiklenmez.",
          )}{" "}
        </p>
        <label>
          {ui("Görüntü modeli")}{" "}
          <select value={model} onChange={(e) => select(e.target.value)}>
            <option value="">{ui("Profil seç")}</option>
            {available.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui("JPEG veya PNG · En çok 4 MB")}{" "}
          <input
            type="file"
            accept="image/jpeg,image/png"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              setImage("");
              if (!f) return;
              void run(async () => {
                if (
                  f.size > 4000000 ||
                  !["image/jpeg", "image/png"].includes(f.type)
                )
                  throw "JPEG veya PNG seç.";
                const bitmap = await createImageBitmap(f);
                try {
                  const ratio = Math.min(
                      1,
                      1600 / Math.max(bitmap.width, bitmap.height),
                    ),
                    c = document.createElement("canvas");
                  c.width = Math.max(1, Math.round(bitmap.width * ratio));
                  c.height = Math.max(1, Math.round(bitmap.height * ratio));
                  const ctx = c.getContext("2d");
                  if (!ctx) throw Error();
                  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
                  const data = c.toDataURL("image/jpeg", 0.86).split(",")[1];
                  if (!data || data.length > 2600000) throw "Görüntüyü küçült.";
                  setImage(data);
                  return "Görsel hazır.";
                } finally {
                  bitmap.close();
                }
              });
            }}
          />
        </label>
        {image && (
          <img
            style={{ maxHeight: 180, maxWidth: "100%" }}
            alt={ui("İncelenecek görsel")}
            src={"data:image/jpeg;base64," + image}
          />
        )}
        <label>
          {ui("Sorular · Her satıra bir soru, en fazla altı")}{" "}
          <textarea
            rows={3}
            value={q}
            maxLength={1805}
            onChange={(e) => ask(e.target.value)}
          />
        </label>
        <label>
          {ui("Yanıt türü")}{" "}
          <select
            value={kind}
            onChange={(e) => pick(z.enum(kinds).parse(e.target.value))}
          >
            <option value="predicate">{ui("Evet veya hayır")}</option>
            <option value="choice">{ui("Seçenek")}</option>
            <option value="score">{ui("0–10 puan")}</option>
          </select>
        </label>
        {kind === "choice" && (
          <label>
            {ui("Seçenekler · Virgülle ayır")}{" "}
            <input
              maxLength={520}
              value={choices}
              onChange={(e) => write(e.target.value)}
            />
          </label>
        )}
        <button
          disabled={!image || !model || !q.trim()}
          onClick={() =>
            void run(async () => {
              const item = available.find((v) => v.id === model);
              if (!item) throw "İzinli profil bulunamadı.";
              const question = {
                kind,
                question: q,
                choices: choices.split(",").map((c) => c.trim()),
              };
              const questions = q
                .split(/\r?\n/u)
                .filter((v) => v.trim())
                .map((value) => ({ ...question, question: value.trim() }));
              const content = decisionPrompt(questions);
              if (
                !confirm(
                  "Görsel ve soru " + item.url + " adresine gönderilsin mi?",
                )
              )
                return "İptal edildi.";
              const answer = await askBrain(
                item,
                content,
                { image },
                new AbortController().signal,
              );
              return decisions(questions, answer)
                .map(
                  (row, i) =>
                    questions[i].question +
                    " · " +
                    ((row.value === null
                      ? "Belirsiz"
                      : row.value === true
                        ? "Evet"
                        : row.value === false
                          ? "Hayır"
                          : row.value) +
                      " · Model güveni %" +
                      Math.round(row.confidence * 100) +
                      " · " +
                      row.evidence),
                )
                .join("\n");
            })
          }
        >
          {ui("Seçilen modelle incele")}{" "}
        </button>
      </details>
      <p style={{ whiteSpace: "pre-line" }} role="status">
        {busy ? ui("Çalışıyor…") : message}
      </p>
    </fieldset>
  );
}
