import { ui } from "./locale";
import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import { review } from "./ScreenReview";
import { restricted } from "./screenPolicy";
import type { Preferences } from "./preferences";
import type { Entry } from "./profile";
import { askBrain } from "./brainModel";
import { requiresHuman } from "./routineCompiler";
import { activity } from "./workload";
import {
  mapRegion,
  matchingLine,
  parseVisual,
  resultFor,
  visualPrompt,
  type Session,
  type Region,
} from "./visualBrainFlow";
const sources = z.array(
  z.object({ key: z.string().regex(/^[wm]:[0-9:]+$/u), title: z.string() }),
);
const capture = z.tuple([
  z.string().base64(),
  z.string(),
  z.number().int().positive(),
]);
const lines = z.array(
  z.tuple([z.number().int(), z.number().int(), z.number().int()]),
);
interface Props {
  startOpen?: boolean;
  profiles: Entry[];
  p: Preferences;
}
async function frame(s: Session, p: Preferences) {
  const key = s.source;
  const guard = (text: string) => {
    if (restricted(text, p.screen.blocked) || requiresHuman(text))
      throw "Hassas ekran algılandı. Kontrol sende.";
  };
  if (s.image) {
    const [image, ocr, ticket] = capture.parse(
      await invoke("inspect_frame", { source: key, detail: p.screen.detail }),
    );
    guard(ocr);
    return { image, ocr, ticket, coords: [] };
  }
  const raw = await invoke<string>("observe", {
    source: key,
    guard: true,
    reading: true,
    vision: false,
  });
  const [ocr, coords] = z
    .tuple([z.string(), z.string()])
    .parse(JSON.parse(raw));
  if (!ocr.trim()) throw "Metin okunamadı. Görüntü kipini seç.";
  guard(ocr);
  return { image: "", ocr, ticket: 0, coords: lines.parse(JSON.parse(coords)) };
}
async function imageReview(image: string, detail: boolean) {
  const i = new Image();
  i.crossOrigin = "anonymous";
  i.src = "data:image/jpeg;base64," + image;
  await i.decode();
  const canvas = document.createElement("canvas");
  canvas.width = i.naturalWidth;
  canvas.height = i.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw "Görüntü açılamadı.";
  ctx.drawImage(i, 0, 0);
  const region: Region = {
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    fullWidth: canvas.width,
    fullHeight: canvas.height,
  };
  const value = await review(
    canvas,
    detail,
    undefined,
    false,
    (left, top, width, height) =>
      Object.assign(region, { left, top, width, height }),
  );
  if (!region.width) throw "Alan seçimi doğrulanamadı.";
  return { region, value };
}
export function VisualBrain({ profiles, p, startOpen }: Props) {
  const [list, setList] = useState<z.infer<typeof sources>>([]);
  const [session, set] = useState<Session>({
    source: "",
    goal: "",
    expected: "",
    model: "",
    image: false,
    steps: [],
  });
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const selected = profiles.find(
    (item) => item.id === session.model && !p.blocked.includes(item.id),
  );
  const stop = () => {
    controller.current?.abort();
    controller.current = null;
    wait(false);
    tell("Görsel plan durdu.");
    set((old) => ({ ...old, steps: [] }));
  };
  useEffect(() => {
    const reset = () => {
      stop();
      setList([]);
      set({
        source: "",
        goal: "",
        expected: "",
        model: "",
        image: false,
        steps: [],
      });
      tell("");
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && controller.current) stop();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("talon-lock", reset);
    return () => {
      controller.current?.abort();
      controller.current = null;
      window.removeEventListener("keydown", escape);
      window.removeEventListener("talon-lock", reset);
    };
  }, [
    p.space,
    p.captureEnabled,
    p.screen.source,
    p.screen.blocked,
    p.offline,
    p.operation,
  ]);
  useEffect(() => {
    if (controller.current) stop();
  }, [selected?.url, selected?.model]);
  const patch = (change: Partial<Session>) => {
    set((old) => ({ ...old, ...change, steps: [] }));
    tell("");
  };
  async function run(scan = false) {
    if (controller.current || !p.captureEnabled) return;
    const c = new AbortController();
    controller.current = c;
    const expires = performance.now() + 150000;
    const valid = () => {
      if (performance.now() >= expires) throw "Süre doldu.";
      if (c.signal.aborted) throw "Durduruldu.";
    };
    const stopCurrent = () => {
      if (controller.current === c) stop();
    };
    const timeout = setTimeout(stopCurrent, 150000);
    const job = activity("Görsel plan", "Ekran denetleniyor", stopCurrent);
    wait(true);
    tell("Kaynak denetleniyor…");
    try {
      if (scan) {
        const all = sources
          .parse(await invoke("sources"))
          .filter((item) => !p.screen.source || p.screen.source === item.key);
        valid();
        setList(all);
        patch({ source: all.length === 1 ? all[0].key : "" });
        if (!all.length)
          tell("Kilitli kaynak görünmüyor. Ekran ayarlarını kontrol et.");
        return;
      }
      const src = list.find((item) => item.key === session.source);
      if (!src || !selected || (p.screen.source && p.screen.source !== src.key))
        throw "Modeli ve izinli kaynağı seç.";
      const address = new URL(selected.url);
      const local = ["127.0.0.1", "localhost", "[::1]"].includes(
        address.hostname,
      );
      if (p.offline && !local) throw "Çevrimdışı kipte yerel profil seç.";
      if (
        !confirm(
          src.title +
            " · " +
            selected.name +
            " · " +
            address.origin +
            "\nYeni kare cihazda kontrol edilsin mi? Gerekirse önizlemede onayladığın " +
            (session.image ? "görüntü" : "metin") +
            " ve görev bilgisi " +
            (local ? "yerel modele" : "harici sağlayıcıya") +
            " gönderilecek.",
        )
      )
        return tell("İptal edildi.");
      valid();
      const first = await frame(session, p);
      valid();
      const done = resultFor(session, first.ocr);
      if (done) {
        tell(done);
        set({ ...session, steps: [] });
        return;
      }
      const view = first.image
        ? await imageReview(first.image, p.screen.detail)
        : undefined;
      const content = view?.value ?? (await review(first.ocr));
      valid();
      if (
        !content.trim() ||
        (!view &&
          (restricted(content, p.screen.blocked) || requiresHuman(content)))
      )
        throw "Paylaşım içeriği uygun değil.";
      job.update("Öneri bekleniyor");
      tell("Öneri bekleniyor…");
      const text = await askBrain(
        selected,
        visualPrompt(session),
        view ? { image: content } : { ocr: content },
        c.signal,
      );
      valid();
      const suggestion = parseVisual(text, session);
      if (
        !confirm(
          "Model önerisi · " +
            suggestion.name +
            "\n" +
            suggestion.reason +
            "\nYalnızca yerini göster?",
        )
      )
        return tell("İptal edildi.");
      valid();
      const latest = await frame(session, p);
      valid();
      const finished = resultFor(session, latest.ocr);
      if (finished) {
        tell(finished);
        set({ ...session, steps: [] });
        return;
      }
      let activated = false;
      if (suggestion.action === "point" && view) {
        if (first.image !== latest.image) throw "Kare değişti. Yeniden incele.";
        await invoke("annotate", {
          kind: "point",
          ticket: latest.ticket,
          points: mapRegion(view.region, suggestion.x, suggestion.y),
        });
        valid();
        if (
          p.operation === "drive" &&
          session.source.startsWith("w:") &&
          p.pointerModel === selected.id &&
          suggestion.confidence !== undefined &&
          suggestion.confidence >= 0.7 &&
          /^(Ayarlar|Settings|Görünüm|View|Genel|General|Yardım|Help|Menü|Menu|Geri|Back|Ara|Search)$/u.test(
            suggestion.name,
          )
        ) {
          const correct = confirm(
            "İşaret tam olarak “" +
              suggestion.name +
              "” düğmesinde mi? Yanıt bu oturumun isabet ölçümüne eklenir.",
          );
          const [hits, total] = await invoke<[number, number]>("calibrate", {
            profile: selected.id,
            model: selected.model,
            confidence: suggestion.confidence,
            correct,
          });
          valid();
          if (
            correct &&
            (total < 5 || hits / total >= 0.7) &&
            confirm(
              ui(
                "Hedefi yeniden denetleyip Windows düğme onayını aç? Yalnız Not Defteri, Paint ve Hesap Makinesi desteklenir.",
              ),
            )
          ) {
            const checkFrame = await frame(session, p);
            valid();
            if (checkFrame.image !== latest.image)
              throw "Kare değişti. İşlem gönderilmedi.";
            await invoke("annotate", {
              kind: "activate",
              ticket: checkFrame.ticket,
              expected: suggestion.name,
              points: mapRegion(view.region, suggestion.x, suggestion.y),
            });
            activated = true;
          }
        }
      } else if (suggestion.action === "line" && !view) {
        const i = matchingLine(latest.ocr, suggestion.name);
        if (
          i < 0 ||
          matchingLine(content, suggestion.name) < 0 ||
          latest.ocr !== first.ocr ||
          !latest.coords[i]
        )
          throw "Hedef satırı değişti veya seçilen alanda bulunamadı.";
        const [, x, y] = latest.coords[i];
        await invoke("reading_point", { x, y });
      } else throw "Öneri geçersiz.";
      valid();
      tell(
        suggestion.name +
          " · " +
          suggestion.reason +
          (activated
            ? " · İstek iletildi. Sonucu denetle."
            : " · Hedefi kontrol edip adımı kendin uygula. Ardından sonucu denetle."),
      );
      set({ ...session, steps: [...session.steps, suggestion.name] });
    } catch (e) {
      if (!c.signal.aborted)
        tell(
          typeof e === "string"
            ? e
            : "Öneri veya ekran biçimi doğrulanamadı. İşlem yapılmadı.",
        );
    } finally {
      clearTimeout(timeout);
      job.done();
      if (controller.current === c) {
        controller.current = null;
        wait(false);
      }
    }
  }
  const active = session.steps.length > 0;
  return (
    <details
      open={startOpen}
      ref={(el) => {
        if (el && startOpen && el.open) el.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary>{ui("Görsel görev rehberi")}</summary>
      <p>
        {ui(
          "Her adım ayrı onay ister. Doğrudan kontrolde kayıtlı imleç modeli ile desteklenen gezinme düğmelerini etkinleştirebilirsin. Diğer hedefleri kendin seç. Sonuç, yeni karede tam metin satırıyla yerel olarak denetlenir.",
        )}{" "}
      </p>
      {!p.captureEnabled && <p>{ui("Ekran erişimini açıp kaydet.")}</p>}
      <fieldset disabled={!p.captureEnabled || busy}>
        <label>
          {ui("Rehber modeli")}{" "}
          <select
            value={session.model}
            onChange={(e) => patch({ model: e.target.value })}
          >
            <option value="">{ui("Model seç")}</option>
            {profiles
              .filter((item) => !p.blocked.includes(item.id))
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.model}
                </option>
              ))}
          </select>
        </label>
        <label>
          {ui("Paylaşım yöntemi")}{" "}
          <select
            value={session.image ? "image" : "text"}
            onChange={(e) => patch({ image: e.target.value === "image" })}
          >
            <option value="text">{ui("Ekran metni · OCR")}</option>
            <option value="image">
              {ui("Görüntü · Görsel model gerekir")}
            </option>
          </select>
        </label>
        <button type="button" onClick={() => void run(true)}>
          {ui("İzinli kaynakları getir")}{" "}
        </button>
        <label>
          {ui("Rehber kaynağı")}{" "}
          <select
            value={session.source}
            onChange={(e) => patch({ source: e.target.value })}
          >
            <option value="">{ui("Pencere veya monitör seç")}</option>
            {list.map((item) => (
              <option key={item.key} value={item.key}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ui("İstenen işlem")}{" "}
          <input
            maxLength={400}
            value={session.goal}
            onChange={(e) => patch({ goal: e.target.value })}
          />
        </label>
        <label>
          {ui("Beklenen sonuç satırı")}{" "}
          <input
            maxLength={160}
            value={session.expected}
            onChange={(e) => patch({ expected: e.target.value })}
          />
        </label>
        <button
          type="button"
          disabled={
            !selected ||
            !session.source ||
            !session.expected.trim() ||
            !session.goal.trim()
          }
          onClick={() => void run()}
        >
          {active ? ui("Sonucu denetle ve ilerle") : ui("İlk hedefi bul")}
        </button>
      </fieldset>
      {(busy || active) && (
        <button type="button" onClick={stop}>
          {ui("Görsel planı durdur")}{" "}
        </button>
      )}
      <p role="status">
        {active && session.steps.length + "/6 · "}
        {message}
      </p>
    </details>
  );
}
