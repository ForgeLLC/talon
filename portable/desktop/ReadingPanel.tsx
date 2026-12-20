import { useEffect, useState, useRef } from "react";
import { z } from "zod";
const parsed = z.object({ id: z.uuid(), lines: z.array(z.string()).min(1) });
export function ReadingPanel({
  display,
  tr,
  disabled,
}: {
  display?: number;
  tr: boolean;
  disabled: boolean;
}) {
  const [notice, show] = useState(""),
    [active, set] = useState(false),
    seq = useRef(0),
    playing = useRef(false);
  const t = (a: string, b: string) => (tr ? a : b);
  function stop() {
    seq.current++;
    if (playing.current) {
      playing.current = false;
      speechSynthesis.cancel();
      void window.talon.request({ type: "stop" });
    }
    set(false);
    show("");
  }
  useEffect(() => {
    window.addEventListener("talon-stop", stop);
    return () => {
      window.removeEventListener("talon-stop", stop);
      stop();
    };
  }, [display, tr]);
  async function read() {
    const voice = speechSynthesis
      .getVoices()
      .find((v) => v.localService && v.lang.startsWith(tr ? "tr" : "en"));
    if (!voice) {
      show(t("Yerel ses bulunamadı.", "Local voice unavailable."));
      return;
    }
    const token = ++seq.current;
    set(true);
    playing.current = true;
    try {
      const status = await window.talon.request({ type: "speechStatus" });
      if (token !== seq.current) return;
      if (!status.ok || status.value !== "clear") {
        playing.current = false;
        set(false);
        show(
          t(
            "Görüşme algılandı veya kontrol edilemedi. Okuma başlamadı.",
            "Meeting detected or check unavailable. Reading skipped.",
          ),
        );
        return;
      }
      const r = await window.talon.request({ type: "readAlong", display });
      if (token !== seq.current) return;
      if (!r.ok || typeof r.value !== "string") throw Error();
      const { lines, id } = parsed.parse(JSON.parse(r.value));
      for (const [index, text] of lines.entries()) {
        if (token !== seq.current) return;
        const mark = await window.talon.request({ type: "line", index, id });
        if (token !== seq.current) return;
        if (!mark.ok) throw Error();
        show(text);
        await new Promise<void>((resolve, reject) => {
          const speech = new SpeechSynthesisUtterance(text);
          speech.voice = voice;
          speech.lang = voice.lang;
          speech.onboundary = (e) => {
            if (token === seq.current && e.name === "word")
              show(text.slice(e.charIndex).split(/\s/)[0] || text);
          };
          speech.onend = () => resolve();
          speech.onerror = () => reject(Error());
          speechSynthesis.speak(speech);
        });
      }
      if (token === seq.current) stop();
    } catch {
      if (token === seq.current) {
        stop();
        show(
          t(
            "Ekran okuma durdu. Pencere kilidini, ekran iznini ve yerel sesi kontrol et.",
            "Reading stopped. Check window lock, display permission and local voice.",
          ),
        );
      }
    }
  }
  return (
    <div>
      <button disabled={disabled && !active} onClick={active ? stop : read}>
        {active
          ? t("Okumayı durdur", "Stop reading")
          : t(
              "Ekranı satırları göstererek oku",
              "Read and highlight screen lines",
            )}
      </button>
      <p>{notice}</p>
    </div>
  );
}
