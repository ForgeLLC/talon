import { invoke } from "@tauri-apps/api/core";
import { runWithFallback } from "./ModelLab";
import type { Entry } from "./profile";
import { restricted,screenSchema } from "./screenPolicy";

export const localBrain = (item: Entry) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(new URL(item.url).hostname);
export function availableBrains(
  items: Entry[],
  policy: { offline: boolean; blocked: string[] },
) {
  return items.filter(
    (item) =>
      !policy.blocked.includes(item.id) &&
      (!policy.offline || localBrain(item)),
  );
}
interface Timing {
  id: string;
  model: string;
  origin: string;
  ms: number;
  ok: boolean;
  kind: string;
}
let recent: Timing[] = [];
const listeners = new Set<() => void>();
export function subscribeBrain(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function brainStats() {
  return recent;
}
function publish(rows: Timing[]) {
  recent = rows;
  for (const update of listeners) update();
}
let epoch = 0;
export function clearBrain() {
  epoch++;
  publish([]);
}
window.addEventListener("talon-lock", clearBrain);
export async function askBrain(
  profile: Entry,
  prompt: string,
  screen: { ocr?: string; image?: string },
  signal: AbortSignal,
): Promise<string> {
  const version = epoch;
  const check = () => {
    if (version !== epoch || signal.aborted) throw "Karar isteği iptal edildi.";
  };
  check();
  if (
    !prompt.trim() ||
    prompt.length > 10000 ||
    (!screen.image && !screen.ocr) ||
    (screen.ocr?.length ?? 0) > 18000 ||
    (screen.image?.length ?? 0) > 2700000
  )
    throw "Karar için geçerli bir görev ve gözlem gerekiyor.";
  const local = localBrain(profile);
  const origin = new URL(profile.url).origin;
  if (!local) {
    const prefs = await invoke<{
      offline: boolean;
      captureEnabled: boolean;
      blocked: string[];
      screen: { blocked: string };
    }>("preferences");
    check();
    if (
      !prefs.captureEnabled ||
      prefs.offline ||
      prefs.blocked.includes(profile.id)
    )
      throw "Ekran veya sağlayıcı izni kapalı.";
    if (screen.ocr && restricted(screen.ocr, screenSchema.parse(prefs.screen??{}).blocked))
      throw "Hassas içerik algılandı. Paylaşım engellendi.";
    const description = [
      profile.model,
      profile.url,
      "Bu turda yalnız bu sağlayıcı kullanılacak.",
      screen.image
        ? "İncelenen görüntü · " +
          Math.ceil((screen.image.length * 0.75) / 1024) +
          " KB"
        : "",
      screen.ocr ? "Ekran metni · " + screen.ocr : "",
      "Görev · " + prompt,
      "Gönderilsin mi?",
    ]
      .filter(Boolean)
      .join("\n");
    if (!confirm(description)) throw "Paylaşım iptal edildi.";
  }
  check();
  const ticket = crypto.randomUUID();
  const cancel = () => void invoke("cancel_brain", { ticket }).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const started = performance.now();
  let ok = false;
  try {
    const result = await runWithFallback({
      single: true,
      id: profile.id,
      request: {
        mode: "chat",
        localOnly: local,
        brain: {
          ticket,
          url: profile.url,
          model: profile.model,
          protocol: profile.protocol,
        },
        messages: [{ role: "user", content: prompt }],
        screen,
      },
    });
    check();
    if (!result.text) throw result.error || "Model yanıt vermedi.";
    ok = true;
    return result.text
      .trim()
      .replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, "$1")
      .trim();
  } finally {
    signal.removeEventListener("abort", cancel);
    if (version === epoch && !signal.aborted)
      publish(
        [
          ...recent,
          {
            id: profile.id,
            model: profile.model,
            origin,
            ms: Math.round(performance.now() - started),
            ok,
            kind: screen.image ? "Görüntü" : "Metin",
          },
        ].slice(-100),
      );
  }
}
