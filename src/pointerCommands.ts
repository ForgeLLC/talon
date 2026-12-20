import { review, DisplayedMark } from "./ScreenReview";
import { screenSchema, restricted } from "./screenPolicy";
import { invoke } from "@tauri-apps/api/core";
import { parseDrawing } from "./gestureMath";
export async function pointerCommand(s: string) {
  if (s === "hedef seç" || s === "ekranda hedef seç") {
    let cancelled = false;
    const stop = () => {
      cancelled = true;
    };
    window.addEventListener("talon-lock", stop);
    window.addEventListener("talon-stop-review", stop);
    try {
      const p = await invoke<{ screen?: unknown }>("preferences");
      const screen = screenSchema.parse(p.screen ?? {});
      const [data, ocr, ticket] = await invoke<[string, string, number]>(
        "inspect_frame",
        { source: screen.source, detail: true },
      );
      if (!ticket || cancelled || restricted(ocr, screen.blocked))
        throw "Görüntü incelemeye uygun değil.";
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.src = "data:image/jpeg;base64," + data;
      await image.decode();
      if (cancelled) throw "Oturum değişti.";
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw "Görüntü açılamadı.";
      ctx.drawImage(image, 0, 0);
      await review(
        canvas,
        false,
        { ticket, left: 0, top: 0, width: canvas.width, height: canvas.height },
        true,
      );
      return "İnceleme kapandı.";
    } catch (e) {
      if (e instanceof DisplayedMark) return e.message;
      throw e;
    } finally {
      window.removeEventListener("talon-stop-review", stop);
      window.removeEventListener("talon-lock", stop);
    }
  }
  const drawing = parseDrawing(s);
  if (!drawing) return null;
  await invoke("annotate", { ...drawing, ticket: 0 });
  return drawing.kind === "clear"
    ? "Çizim kaldırıldı."
    : "Ekranda altı saniye gösteriliyor.";
}
