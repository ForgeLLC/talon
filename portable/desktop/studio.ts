import { routes, price } from "./provider";
import { z } from "zod";
import { profile } from "../../src/profile";
import { voiceSchema } from "../../src/voice";
const savedProfile = z.strictObject({
  label: z.string().trim().min(1).max(60),
  target: profile,
  price: price.optional(),
});
export const studioSchema = z
  .strictObject({
    offline: z.boolean().default(false),
    history: z.boolean().default(true),
    continuous: z.boolean().default(false),
    voice: voiceSchema.prefault({}),
    quietMeetings: z.boolean().default(false),
    speechVoice: z.string().max(500).default(""),
    recognition: z.enum(["auto", "tr", "en"]).default("auto"),
    reduced: z.boolean().default(false),
    largeText: z.boolean().default(false),
    profiles: z.array(savedProfile).max(24).default([]),
    routes: routes.prefault({}),
    speaker: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .default("alloy"),
    preferred: z.string().max(60).default(""),
  })
  .refine(
    (v) =>
      new Set(v.profiles.map((p) => p.label.toLowerCase())).size ===
        v.profiles.length &&
      Object.values(v.routes).every(
        (id) => !id || v.profiles.some((p) => p.label === id),
      ) &&
      (!v.preferred || v.profiles.some((p) => p.label === v.preferred)),
  );
export type Studio = z.infer<typeof studioSchema>;
export const defaults = studioSchema.parse({});
