import { track } from "./workload";
import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import type { Preferences } from "./preferences";
import { review } from "./ScreenReview";
import { changedRegion, restricted } from "./screenPolicy";
export { restricted, screenSchema } from "./screenPolicy";
let prior: { key: string; pixels: ImageData } | undefined;
const coords = z.array(
  z.tuple([z.number().int(), z.number().int(), z.number().int()]),
);
let reading:
  | { text: string; lines: z.infer<typeof coords>; last: number; time: number }
  | undefined;
export function followReading(text: string, index: number) {
  if (!reading || reading.text !== text || index < 0) return;
  const now = performance.now();
  const line = reading.lines.findLast(([start]) => start <= index);
  if (!line || (line[0] === reading.last && now - reading.time < 1150)) return;
  retainReading();
  reading.last = line[0];
  reading.time = now;
  void invoke("reading_point", { x: line[1], y: line[2] }).catch(() => {
    reading = undefined;
  });
}
let readingTimer: number | undefined,
  epoch = 0;
function retainReading() {
  clearTimeout(readingTimer);
  readingTimer = window.setTimeout(() => {
    reading = undefined;
  }, 90000);
}
export function clearFrame() {
  void invoke("forget_frame").catch(() => {});
  epoch++;
  reading = undefined;
  prior = undefined;
}
window.addEventListener("talon-lock", clearFrame);
let purge: number | undefined;
async function crop(canvas: HTMLCanvasElement, key: string, diff: boolean) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw "Görsel okunamadı.";
  const { width: w, height: h } = canvas;
  const pixels = diff ? ctx.getImageData(0, 0, w, h) : undefined;
  const before = prior?.key === key ? prior.pixels : null;
  let frame = canvas,
    left = 0,
    top = 0;
  if (pixels && before && before.width === w && before.height === h) {
    const { x, y, right, bottom } = changedRegion(pixels, before);
    left = x;
    top = y;
    frame = document.createElement("canvas");
    frame.width = Math.min(w, right + 13) - x;
    frame.height = Math.min(h, bottom + 13) - y;
    const out = frame.getContext("2d");
    if (!out) throw "Kırpma yapılamadı.";
    out.drawImage(canvas, -x, -y);
  }
  return {
    frame,
    left,
    top,
    remember: () => {
      clearTimeout(purge);
      prior = pixels ? { key, pixels } : undefined;
      purge = window.setTimeout(() => {
        prior = undefined;
      }, 90000);
    },
  };
}
export function capture(vision: boolean, prefs: Preferences, local = false) {
  return track(
    vision ? "Görüntü" : "Ekran metni",
    "Yakalama ve inceleme",
    () => captureFrame(vision, prefs, local),
    clearFrame,
  );
}
async function captureFrame(
  vision: boolean,
  prefs: Preferences,
  local = false,
): Promise<string> {
  if (!prefs.captureEnabled) throw "Ekran izni kapalı.";
  const { source, blocked, diff, detail, review: preview } = prefs.screen;
  const started = epoch;
  if (local && !vision) {
    const raw = await invoke<string>("observe", {
      source,
      vision: false,
      guard: false,
      reading: true,
    });
    if (started !== epoch) throw "Okuma durdu.";
    const [text, lines] = z
      .tuple([z.string(), z.string()])
      .parse(JSON.parse(raw));
    reading = {
      text,
      lines: coords.parse(JSON.parse(lines)),
      last: -1,
      time: 0,
    };
    retainReading();
    return text;
  }
  const [data, ocr, ticket] =
    vision && !local
      ? await invoke<[string, string, number]>("inspect_frame", {
          source,
          detail,
        })
      : [
          await invoke<string>("observe", { source, vision, guard: !local }),
          "",
        ];
  if (started !== epoch) throw "Paylaşım durdu.";
  if (!local && restricted(ocr, blocked))
    throw "Hassas alan adı algılandı. Paylaşım engellendi.";
  if (local) return data;
  if (!vision) {
    if (!data.trim()) throw "Okunabilir metin bulunamadı.";
    if (restricted(data, blocked))
      throw "Hassas içerik algılandı. Paylaşım engellendi.";
    const safe = preview ? await review(data) : data;
    if (started !== epoch) throw "Paylaşım durdu.";
    return safe;
  }
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = "data:image/jpeg;base64," + data;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw "Görsel yüklenemedi.";
  ctx.drawImage(image, 0, 0);
  const { frame, remember, left, top } = await crop(canvas, source, diff);
  if (started !== epoch) throw "Paylaşım durdu.";
  const result =
    preview || diff || detail
      ? await review(
          frame,
          detail,
          typeof ticket === "number" && ticket
            ? { ticket, left, top, width: canvas.width, height: canvas.height }
            : undefined,
        )
      : data;
  if (started !== epoch) throw "Paylaşım durdu.";
  remember();
  return result;
}
