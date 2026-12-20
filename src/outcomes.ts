import { invoke } from "@tauri-apps/api/core";
export interface PendingAction {
  id: string;
  at: number;
  kind: string;
}
export function pendingActions() {
  return invoke<PendingAction[]>("outcomes", { op: "list", id: "", kind: "" });
}
export async function resolveAction(id: string) {
  if (inFlight.has(id)) throw "İşlem sürerken sonuç kaydı kapatılamaz.";
  return invoke("outcomes", { op: "clear", id, kind: "" });
}
const inFlight = new Set<string>();
const reserved = new Set<string>();
export async function guardAction<T>(
  kind: string,
  scope: string[],
  run: () => Promise<T>,
  uncertain: (result: T) => boolean,
) {
  // Reserve before the asynchronous digest so a later request cannot overtake the first.
  const key = JSON.stringify([kind, ...scope]);
  if (reserved.has(key)) throw "Aynı işlem hâlâ sürüyor.";
  reserved.add(key);
  try {
    const data = new TextEncoder().encode(key);
    const id = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
      (n) => n.toString(16).padStart(2, "0"),
    ).join("");
    if (inFlight.has(id)) throw "Aynı işlem hâlâ sürüyor.";
    inFlight.add(id);
    try {
      await invoke("outcomes", { op: "hold", kind, id });
      const result = await run();
      if (!uncertain(result))
        await invoke("outcomes", { op: "done", kind, id });
      return result;
    } finally {
      inFlight.delete(id);
    }
  } finally {
    reserved.delete(key);
  }
}
