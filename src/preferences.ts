import { modeSchema } from "./operation";
import { z } from "zod";
import { invoke } from "@tauri-apps/api/core";
import { voiceSchema } from "./voice";
import { screenSchema } from "./screen";
import { profile } from "./profile";
export const ttsProfile = profile.extend({
  protocol: z.literal("tts-compatible"),
});
export interface Speaker extends z.infer<typeof ttsProfile> {
  id: string;
}
const note = z.object({
  app: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .optional(),
  text: z.string().max(500),
  source: z.string().max(80),
  date: z.number(),
});
export const options = z.object({
  pointerModel: z.string().max(64).default(""),
  documentHeat: z.number().int().min(0).max(110).default(0),
  operation: modeSchema.default("normal"),
  space: z.enum(["personal", "work"]).default("personal"),
  language: z.enum(["tr","en","system"]).default("system"),
  theme: z.enum(["light", "dark", "system"]).default("system"),
  motion: z.boolean().default(true),
  intro: z.boolean().default(true),
  large: z.boolean().default(false),
  contrast: z.boolean().default(false),
  shortcut: z.number().int().min(0).max(2).default(0),
  apps: z
    .array(
      z.object({
        alias: z.string().max(48),
        tool: z.enum([
          "calc",
          "notepad",
          "paint",
          "explorer",
          "chrome",
          "edge",
        ]),
      }),
    )
    .max(20)
    .default([]),
  allowedSite: z.string().max(240).default(""),
  disabledTools: z.array(z.string().max(24)).max(20).default([]),
  width: z.number().int().min(590).max(900).default(622),
  hotkey: z.string().max(28).default(""),
  focusTask: z.string().max(80).default(""),
  edge: z.enum(["center", "left", "right"]).default("center"),
  offline: z.boolean().default(false),
  hello: z.boolean().default(false),
  browser: z.boolean().default(true),
  captureEnabled: z.boolean().default(true),
  blocked: z.array(z.string().max(32)).max(500).default([]),
  days: z.number().int().min(0).max(90).default(7),
  meeting: z.boolean().default(true),
  speaker: z.string().max(512).default(""),
  voiceName: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .default("alloy"),
  voice: voiceSchema.prefault({}),
  screen: screenSchema.prefault({}),
  notes: z.array(note).max(40).default([]),
  focus: z.number().default(0),
  eco: z.boolean().default(false),
  temporary: z.boolean().default(false),
});
export type Preferences = z.infer<typeof options>;
export async function narrate(text: string, prefs: Preferences) {
  if (!prefs.speaker.startsWith("api/"))
    return invoke<string>("speak", { text, voice: prefs.speaker });
  const res = await invoke<{ audio?: string; error?: string }>("run", {
    id: prefs.speaker.slice(4),
    request: { mode: "tts", voice: prefs.voiceName, text },
  });
  if (!res.audio) throw res.error || "Ses alınamadı.";
  return res.audio;
}
