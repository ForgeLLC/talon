import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
const policy = z.object({
  documentHeat: z.number().int().min(0).max(110).default(0),
  space: z.string().max(32).default("personal"),
});
const interrupted = "Belge işlemi başlamadan durduruldu.";
let waiting: AbortController | undefined;
function bounded<T>(signal: AbortSignal, run: () => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(interrupted);
      return;
    }
    const cancel = () => {
      clearTimeout(timeout);
      reject(interrupted);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      reject("Kaynak denetimi zaman aşımına uğradı. Belge başlatılmadı.");
    }, 12000);
    signal.addEventListener("abort", cancel, { once: true });
    Promise.resolve()
      .then(() => {
        if (signal.aborted) throw interrupted;
        return run();
      })
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      });
  });
}
function pause(signal: AbortSignal, delay: number) {
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(interrupted);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
async function checkHeat(
  signal: AbortSignal,
  update: (message: string) => void,
) {
  const end = Date.now() + 600000;
  const load = async () =>
    policy.parse(await bounded(signal, () => invoke("preferences")));
  const first = await load();
  if (!first.documentHeat) return;
  while (!signal.aborted && Date.now() < end) {
    const temperature = z
      .number()
      .finite()
      .min(-40)
      .max(180)
      .parse(
        await bounded(signal, () =>
          invoke("resource_action", {
            action: "temperature",
            model: "",
          }).catch(() => {
            throw "Sıcaklık okunamadı. Belge işlemi başlatılmadı.";
          }),
        ),
      );
    const active = await load();
    if (
      signal.aborted ||
      active.space !== first.space ||
      active.documentHeat !== first.documentHeat
    )
      throw interrupted;
    if (temperature < active.documentHeat && Date.now() < end) return;
    update(
      "Soğuma bekleniyor · " +
        temperature +
        " °C · sınır " +
        active.documentHeat +
        " °C · en çok " +
        Math.max(0, Math.ceil((end - Date.now()) / 1000)) +
        " sn",
    );
    const started = Date.now();
    await pause(signal, Math.min(15000, Math.max(0, end - started)));
    if (Date.now() - started > 30000) throw interrupted;
  }
  throw signal.aborted ? interrupted : "Sıcaklık bekleme süresi doldu.";
}
interface Task {
  reason: string;
  title: string;
  key: string;
  cancelable: boolean;
  stopping: boolean;
}
let task: Task | undefined;
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
function notify(value?: Task) {
  task = value;
  listeners.forEach((fn) => fn());
}
export function useDocumentTask() {
  return useSyncExternalStore(subscribe, () => task);
}
export async function cancelDocument() {
  if (!task?.cancelable || task.stopping) return;
  const current = task;
  notify({ ...current, stopping: true });
  if (waiting) {
    waiting.abort();
    return;
  }
  try {
    await invoke("office_cancel", { key: current.key });
  } catch {
    if (task?.key === current.key) notify(current);
  }
}
export async function runDocument(
  title: string,
  request: { op: number; path: string; arg: string; other: string },
  platform: "windows" | "portable" = "windows",
) {
  if (task) throw "Devam eden belge işlemini bekle.";
  const key = crypto.randomUUID();
  const controller = new AbortController();
  waiting = controller;
  const stop = () => {
    controller.abort();
    if (!waiting && task?.key === key) void cancelDocument();
  };
  window.addEventListener("talon-lock", stop);
  const status = (reason: string) =>
    notify({ key, title, reason, stopping: false, cancelable: true });
  status("Kaynaklar denetleniyor");
  try {
    if (platform === "windows") await checkHeat(controller.signal, status);
    if (controller.signal.aborted) throw interrupted;
    waiting = undefined;
    notify({
      key,
      title,
      reason: "Belge işleniyor",
      stopping: false,
      cancelable: [
        61, 62, 64, 65, 66, 67, 73, 78, 80, 81, 83, 84, 90, 112, 114, 117, 118,
        120,
      ].includes(request.op),
    });
    const result = await invoke("office_run", { request, key });
    if (controller.signal.aborted)
      throw "Oturum değişti. Belge sonucunu dosyadan denetle.";
    return result;
  } finally {
    window.removeEventListener("talon-lock", stop);
    waiting = undefined;
    notify();
  }
}
