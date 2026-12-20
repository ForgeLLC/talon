import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
const subscribers = new Set<() => void>();
let state = { model: "", message: "", busy: false };
const read = () => state;
function update(model: string, message: string, busy = false) {
  state = { model, message, busy };
  subscribers.forEach((callback) => callback());
}
function subscribe(callback: () => void) {
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}
export function useResourceGuard() {
  return useSyncExternalStore(subscribe, read);
}
let timer: number | undefined;
let generation = 0;
let deferred = false;
let resident = "";
let loading = "";
function onLock() {
  const prior = resident;
  resident = "";
  stop();
  if (prior)
    void invoke("resource_action", { action: "unload", model: prior }).catch(
      () => {},
    );
}
function stop() {
  deferred = false;
  generation++;
  window.clearTimeout(timer);
  update("", "İzleme durdu. Ollama kendi saklama süresini uygular.");
}
window.addEventListener("talon-lock", onLock);
export async function releaseModel(model: string) {
  if (!model || (state.model && state.model !== model))
    throw "Etkin modeli kontrol et.";
  if ((deferred || loading === model) && state.model === model) {
    stop();
    update("", "Bekleyen yükleme iptal edildi.");
    return;
  }
  stop();
  const token = generation;
  update(model, "Bellekten çıkarılıyor.", true);
  try {
    await invoke("resource_action", { action: "unload", model });
    if (generation === token) {
      resident = "";
      update("", "Model bellekten çıkarıldı.");
    }
  } catch (e) {
    if (generation === token) update(model, String(e));
  }
}
export async function keepModel(model: string, heat: number, reserve: number) {
  if (
    state.model ||
    loading ||
    !model ||
    ![heat, reserve].every(Number.isInteger) ||
    heat < 0 ||
    heat > 110 ||
    reserve < 0 ||
    reserve > 1048576
  )
    throw "Eşikleri ve etkin modeli kontrol et.";
  const token = ++generation;
  let end = Date.now() + 600000,
    loaded = false,
    lastCheck = Date.now();
  deferred = true;
  async function check() {
    if (generation !== token) return;
    if (Date.now() - lastCheck > 30000) {
      onLock();
      return;
    }
    lastCheck = Date.now();
    if (Date.now() >= end) {
      resident = "";
      deferred = false;
      update(
        "",
        loaded
          ? "Hazır tutma süresi doldu."
          : "Bekleme süresi doldu. Model yüklenmedi.",
      );
      return;
    }
    try {
      update(model, "Kaynaklar denetleniyor.", true);
      const measure = (action: string) =>
        invoke<number>("resource_action", { action, model: "" });
      const memory = await measure("memory");
      if (!Number.isFinite(memory) || memory < 0) throw "Bellek ölçülemedi.";
      if (generation !== token) return;
      const temp = heat && memory >= reserve ? await measure("temperature") : 0;
      if (generation !== token) return;
      if (!Number.isFinite(temp) || temp < -40 || temp > 180)
        throw "Sıcaklık ölçülemedi.";
      const reason =
        memory < reserve
          ? "Serbest RAM " + memory + " MiB"
          : heat && temp >= heat
            ? "Sıcaklık " + temp + " °C"
            : "";
      deferred = !!reason && !loaded;
      if (reason && loaded) {
        await releaseModel(model);
        if (!state.model && generation === token + 1)
          update("", reason + " · Model çıkarıldı.");
        return;
      }
      if (!reason && !loaded) {
        update(model, "Model yükleniyor.", true);
        loading = model;
        try {
          await invoke("resource_action", { action: "load", model });
          if (generation !== token) {
            await invoke("resource_action", { action: "unload", model }).catch(
              () => {},
            );
            return;
          }
          resident = model;
          lastCheck = Date.now();
        } finally {
          loading = "";
        }
        loaded = true;
        end = Date.now() + 600000;
      }
      update(
        model,
        reason
          ? reason + " · 15 saniye sonra tekrar denetlenecek."
          : "Hazır · " +
              memory +
              " MiB boş · " +
              Math.ceil((end - Date.now()) / 1000) +
              " sn",
      );
      timer = window.setTimeout(() => void check(), 15000);
    } catch (e) {
      if (generation === token) {
        if (loaded) {
          await releaseModel(model);
          if (generation === token + 1 && !state.model)
            update("", "Sensör denetimi durdu. Model çıkarıldı.");
        } else update("", "İzleme durdu · " + String(e));
      }
    }
  }
  await check();
}
