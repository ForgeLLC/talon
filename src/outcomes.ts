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
export async function guardAction<T>(
  kind: string,
  scope: string[],
  run: () => Promise<T>,
  uncertain: (result: T) => boolean,
) {
  const data = new TextEncoder().encode(JSON.stringify([kind, ...scope]));
  const id = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
  if (inFlight.has(id)) throw "Aynı işlem hâlâ sürüyor.";
  inFlight.add(id);
  try {
    await invoke("outcomes", { op: "hold", kind, id });
    const result = await run();
    if (!uncertain(result)) await invoke("outcomes", { op: "done", kind, id });
    return result;
  } finally {
    inFlight.delete(id);
  }
}
