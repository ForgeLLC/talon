import { invoke } from "@tauri-apps/api/core";
import { create, plugin, snapshot, tools, type Step } from "./flowState";
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let captured: Step[] | undefined;
function update(value?: Step[]) {
  captured = value;
  listeners.forEach((notify) => notify());
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function useDemo() {
  return useSyncExternalStore(subscribe, () => captured);
}
export function isDemo() {
  return !!captured;
}
export function cancelDemo() {
  update();
}
window.addEventListener("talon-lock", cancelDemo);
export function noteStep(key: string) {
  if (
    !captured ||
    captured.length >= 16 ||
    !Object.hasOwn(tools, key) ||
    key === "site" ||
    key === "question"
  )
    return;
  update([...captured, { tool: key as Step["tool"], when: "always" }]);
}
export function demoCommand(command: string) {
  if (
    /^(rutinleri listele|rutini durdur|rutin (çalıştır|önizle) .+)$/u.test(
      command,
    )
  )
    return import("./namedRoutines").then((m) => m.byName(command));
  if (command === "gösterimi başlat") {
    if (captured) return "Gösterim zaten açık.";
    if (
      !confirm(
        "Yalnızca Talon üzerinden başlatılan destekli uygulama ve gezinme adımları kaydedilecek. Metin ve fare hareketleri kaydedilmez. Başlatılsın mı?",
      )
    )
      return "Vazgeçildi.";
    update([]);
    return "Gösterim açık · En fazla 16 adım. Bitirmek için gösterimi bitir de.";
  }
  if (command === "gösterimi iptal et") {
    cancelDemo();
    return "Gösterim temizlendi.";
  }
  if (command === "gösterimde son adımı sil") {
    if (!captured?.length) return "Silinecek adım yok.";
    const removed = captured.at(-1)!;
    update(captured.slice(0, -1));
    return "Gösterimden çıkarıldı · " + tools[removed.tool];
  }
  if (command === "gösterimi bitir") return finishDemo();
  if (command === "gösterimi listele")
    return captured?.map((s) => tools[s.tool]).join(" → ") || "Henüz adım yok.";
  return null;
}
async function finishDemo() {
  const active = captured;
  if (!active?.length) return "Kaydedilecek adım yok.";
  const prior = await invoke("workflow_load");
  if (active !== captured) return "Gösterim değişti.";
  if (prior && snapshot.parse(prior).verify)
    return "Önce bekleyen adımı doğrula.";
  const name = prompt(
    active.map((s) => tools[s.tool]).join(" → ") +
      "\nEtkin akışın yerine kaydet. Yeni akış adı",
    "Gösterilen akış",
  );
  if (!name || active !== captured) return "Kayıt bekliyor.";
  const plan = plugin.safeParse({ name, steps: active });
  if (!plan.success) return "Akış adı 1–64 karakter olmalı.";
  await invoke("workflow_save", { data: create(plan.data), expected: prior });
  if (active === captured) cancelDemo();
  return "Kaydedildi · " + plan.data.name;
}
export async function perform(tool: string) {
  if (tool === "question" || !Object.hasOwn(tools, tool))
    throw "Geçersiz adım.";
  if (tool.startsWith("nav_"))
    return invoke("navigate", { action: tool.slice(4) });
  return invoke("run_tool", { tool });
}
