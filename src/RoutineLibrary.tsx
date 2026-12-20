import { ui } from "./locale";
import { useEffect, useState } from "react";
import { variables } from "./strategy";
import { Collapsible } from "radix-ui";
import { type Routine } from "./flowState";
import { desk, type DeskRow } from "./desktopVoice";
import { library, replay, stopRoutine, type Entry } from "./namedRoutines";
import {
  inferInstructions,
  observedInstruction,
  type Instruction,
  normalizeName,
  type Named,
} from "./routineCompiler";
const blank: Named = { name: "", app: "", title: "", script: "" };
export default function RoutineLibrary({ flow }: { flow: Routine["plan"] }) {
  const [data, set] = useState<Named>(blank),
    [items, list] = useState<Entry[]>([]),
    [selected, select] = useState<Entry>(),
    [wins, windows] = useState<DeskRow[]>([]),
    [target, lock] = useState(""),
    [rows, controls] = useState<DeskRow[]>([]),
    [message, note] = useState(""),
    [busy, wait] = useState(false);
  const [example, setExample] = useState("");
  const [second, setSecond] = useState("");
  const [verb, setVerb] = useState<Instruction["op"]>("göster");
  const patch = (v: Partial<Named>) => set((old) => ({ ...old, ...v }));
  function load(item?: Entry) {
    setExample("");
    setSecond("");
    setVerb("göster");
    select(item);
    set(item?.data ?? blank);
    lock("");
    controls([]);
    note("");
  }
  useEffect(() => {
    const clear = () => {
      load();
      list([]);
      windows([]);
    };
    window.addEventListener("talon-lock", clear);
    return () => window.removeEventListener("talon-lock", clear);
  }, []);
  async function run(action: () => Promise<string>) {
    if (busy) return;
    wait(true);
    note("İşleniyor…");
    try {
      note(await action());
    } catch (e) {
      note(typeof e === "string" ? e : "Alanları ve erişim iznini kontrol et.");
    } finally {
      wait(false);
    }
  }
  function save() {
    return run(async () => {
      const all = await library();
      if (
        all.some(
          (v) =>
            v.id !== selected?.id &&
            normalizeName(v.data.name) === normalizeName(data.name),
        )
      )
        throw "Bu ad zaten kayıtlı.";
      if (
        !confirm(
          "Rutin ve varsa pencere başlığı şifreli saklanacak. " +
            (selected ? "Seçilen kayıt güncellensin mi?" : "Kaydedilsin mi?"),
        )
      )
        return "İptal edildi.";
      const saved = await library("save", selected, data);
      list(saved);
      load(saved.find((r) => r.id === (selected?.id ?? saved[0].id)));
      return "Kaydedildi.";
    });
  }
  return (
    <Collapsible.Root>
      <Collapsible.Trigger>{ui("Adlandırılmış rutinler")}</Collapsible.Trigger>
      <Collapsible.Content className="grid gap-3">
        <p>
          {ui(
            "Dock komutları · “rutinleri listele”, “rutin önizle raporum”, “rutin çalıştır raporum”, “rutini durdur”. Her çalışma alanında 50 kayıt tutulur. Rutinler silene kadar kalır.",
          )}{" "}
        </p>
        <p role="status" style={{ whiteSpace: "pre-wrap" }}>
          {message}
        </p>
        {busy && (
          <button type="button" onClick={stopRoutine}>
            {ui("Rutin adımlarını durdur")}{" "}
          </button>
        )}
        <fieldset disabled={busy} className="grid gap-2">
          <button
            onClick={() =>
              void run(async () => {
                const rows = await library();
                list(rows);
                return rows.length + " kayıt";
              })
            }
          >
            {ui("Kitaplığı yenile")}{" "}
          </button>
          <label>
            {ui("Kayıt")}{" "}
            <select
              value={selected?.id ?? 0}
              onChange={(e) =>
                load(items.find((v) => v.id === Number(e.target.value)))
              }
            >
              <option value={0}>{ui("Yeni rutin")}</option>
              {items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.data.name} {ui("· sürüm")} {r.version}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui("Rutin adı")}{" "}
            <input
              value={data.name}
              maxLength={64}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <button onClick={() => patch({ flow: data.flow ? undefined : flow })}>
            {data.flow
              ? "Ön adımları kaldır · " + data.flow.name
              : ui("Mevcut akışın adımlarını başa ekle")}
          </button>
          <button
            onClick={() =>
              void run(async () => {
                windows((await desk("windows")).rows);
                return "Hedef pencereyi seç.";
              })
            }
          >
            {ui("Açık pencereleri bul")}{" "}
          </button>
          <label>
            {ui("Pencere")}{" "}
            <select
              value={target}
              onChange={(e) => {
                const id = e.target.value,
                  w = wins.find((r) => r.id === id);
                lock(id);
                controls([]);
                patch({ title: w?.name ?? "", app: w?.details ?? "" });
                if (w)
                  void run(async () => {
                    controls((await desk("controls", id)).rows);
                    return "Bir denetimi seçerek adım ekle.";
                  });
              }}
            >
              <option value="">{ui("Başlık gir")}</option>
              {wins.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} · {w.details}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui("Tam başlık veya değişken")}{" "}
            <input
              value={data.title}
              maxLength={160}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <details>
            <summary>{ui("İki başlıktan değişken çıkar")}</summary>
            <label>
              {ui("İkinci pencere başlığı")}{" "}
              <input
                maxLength={160}
                value={example}
                onChange={(e) => setExample(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={!example.trim() || !data.title.trim()}
              onClick={() =>
                void run(async () => {
                  if (/[{}|]/u.test(data.title + example))
                    throw "Düz metin olarak iki örnek başlık gir.";
                  const title = variables(data.title, example).replace(
                    /\{(alan\d+)\}/gu,
                    "{{$1}}",
                  );
                  if (!title.includes("{{"))
                    throw "Başlıklar arasında fark bulunamadı.";
                  if (
                    title.length > 160 ||
                    (title.match(/\{\{/gu)?.length ?? 0) > 12
                  )
                    throw "Daha kısa başlıklar kullan.";
                  patch({ title });
                  setExample("");
                  return "Başlığı kontrol et. Değişkenler çalıştırırken sorulacak.";
                })
              }
            >
              {ui("Başlığa uygula")}{" "}
            </button>
          </details>
          {data.app && (
            <p>
              {ui("Uygulama ·")} {data.app}
            </p>
          )}
          <details>
            <summary>{ui("İki denetim örneğini karşılaştır")}</summary>
            <label>
              {ui("İkinci örnek · Aynı sıradaki denetim adımları")}{" "}
              <textarea
                rows={3}
                maxLength={4096}
                value={second}
                onChange={(e) => setSecond(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={!second.trim() || !data.script.trim()}
              onClick={() =>
                void run(async () => {
                  const script = inferInstructions(data.script, second);
                  patch({ script });
                  setSecond("");
                  return "Değişen denetim ve grup adları değişken oldu. Kaydetmeden önce kontrol et.";
                })
              }
            >
              {ui("Hedef farklarından değişken çıkar")}{" "}
            </button>
          </details>
          {rows.length > 0 && (
            <>
              <label>
                {ui("Öğretilecek adım")}{" "}
                <select
                  value={verb}
                  onChange={(e) => setVerb(e.target.value as Instruction["op"])}
                >
                  <option value="göster">{ui("Göster")}</option>
                  <option value="bekle">{ui("Hazır olmasını bekle")}</option>
                  <option value="doğrula">{ui("Doğrula")}</option>
                  <option value="etkinleştir">
                    {ui("Düğmeyi etkinleştir")}
                  </option>
                  <option value="yaz">{ui("Değişkenle yaz")}</option>
                </select>
              </label>
              <p>
                {ui(
                  "Seçimin adını ve rolünü kaydeder. İşlem yapılmaz. Düğmeden sonra sonuç denetimi ekle.",
                )}{" "}
              </p>
              <button
                type="button"
                onClick={() =>
                  void run(async () => {
                    controls((await desk("controls", target)).rows);
                    return "Görünür alanlar yenilendi.";
                  })
                }
              >
                {ui("Denetimleri yeniden bul")}{" "}
              </button>
              <label>
                {ui("Adı olan denetimler")}{" "}
                <select
                  value=""
                  onChange={(e) => {
                    const item = rows.find((v) => v.id === e.target.value);
                    if (item)
                      void run(async () => {
                        const script = [
                          data.script,
                          observedInstruction(item, verb),
                        ]
                          .filter(Boolean)
                          .join("\n");
                        if (
                          script.length > 4096 ||
                          script.split("\n").length > 16
                        )
                          throw "Adım sınırı aşıldı.";
                        patch({ script });
                        if (verb === "etkinleştir") setVerb("bekle");
                        return "Denetim adımı eklendi.";
                      });
                  }}
                >
                  <option value="">{ui("Denetim adımı ekle")}</option>
                  {rows
                    .filter((r) => r.name)
                    .map((r, i) => (
                      <option key={i} value={r.id}>
                        {r.name} · {r.details}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          <label>
            {ui("Adımlar")}{" "}
            <textarea
              value={data.script}
              rows={5}
              maxLength={4096}
              onChange={(e) => patch({ script: e.target.value })}
            />
          </label>
          <p>
            {ui(
              "Her satırda işlem | etiket | rol | grup | değer. Rol ve grup isteğe bağlıdır. Etkinleştir adımından sonra bekle veya doğrula gerekli. Yazma sadece boş Edit alanına yapılır.",
            )}{" "}
          </p>
          <pre className="overflow-auto">
            {ui(
              "göster | Arama | Edit\nyaz | Arama | Edit | | {{konu}}\netkinleştir | Ara | Button\nbekle | Sonuçlar",
            )}
          </pre>
          <button onClick={() => void run(() => replay(data, true))}>
            {ui("Adımları derle ve önizle")}{" "}
          </button>
          <button onClick={() => void run(() => replay(data))}>
            {ui("Onaylarla çalıştır")}{" "}
          </button>
          <button onClick={() => void save()}>
            {selected
              ? ui("Kayıtlı rutini güncelle")
              : ui("Rutin olarak kaydet")}
          </button>
          {selected && (
            <button
              onClick={() =>
                void run(async () => {
                  if (!confirm(selected.data.name + " silinsin mi?"))
                    return "İptal edildi.";
                  list(await library("delete", selected));
                  load();
                  return "Silindi.";
                })
              }
            >
              {ui("Rutini sil")}{" "}
            </button>
          )}
        </fieldset>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
