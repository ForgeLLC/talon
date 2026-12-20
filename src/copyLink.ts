import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
const mark = z.tuple([
  z.number().int().positive().max(4294967295),
  z.number().int().nonnegative().max(4294967295),
]);
export async function copyLink(text: string): Promise<void> {
  const before = mark.parse(await invoke("copy_mark"));
  await invoke("copy_text", { text, mark: before });
}
