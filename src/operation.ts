import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
export const modeSchema = z.enum([
  "normal",
  "preview",
  "guide",
  "background",
  "drive",
]);
export type Operation = z.infer<typeof modeSchema>;
export async function operationMode(): Promise<Operation> {
  return modeSchema.parse(await invoke("operation_mode"));
}
export const modeLabels = {
  normal: "Standart",
  preview: "Prova",
  guide: "Rehber",
  background: "Arka plan",
  drive: "Doğrudan kontrol",
};
