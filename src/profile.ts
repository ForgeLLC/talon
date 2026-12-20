import { z } from "zod";
export const protocols = [
  "compatible",
  "openai",
  "anthropic",
  "google",
] as const;
export const profile = z
  .object({
    name: z.string().trim().min(1).max(60),
    model: z
      .string()
      .trim()
      .min(1)
      .max(150)
      .regex(/^[a-zA-Z0-9._:/@+-]+$/),
    protocol: z.enum(protocols),
    url: z
      .string()
      .trim()
      .max(512)
      .url()
      .refine((s) => {
        try {
          const u = new URL(s);
          return (
            !u.username &&
            !u.password &&
            !u.search &&
            !u.hash &&
            (u.protocol === "https:" ||
              (u.protocol === "http:" &&
                ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
          );
        } catch {
          return false;
        }
      }, "HTTPS veya yerel HTTP adresi girin."),
  })
  .strict();
export type Profile = z.infer<typeof profile>;
export interface Entry extends Profile {
  id: string;
}
export interface Message {
  role: "user" | "assistant";
  content: string;
}
export const presets: Profile[] = [
  {
    name: "Ollama",
    protocol: "compatible",
    url: "http://127.0.0.1:11434/v1",
    model: "",
  },
  {
    name: "LM Studio",
    protocol: "compatible",
    url: "http://127.0.0.1:1234/v1",
    model: "",
  },
  {
    name: "OpenAI",
    protocol: "openai",
    url: "https://api.openai.com/v1",
    model: "",
  },
  {
    name: "Anthropic",
    protocol: "anthropic",
    url: "https://api.anthropic.com/v1",
    model: "",
  },
  {
    name: "Gemini",
    protocol: "google",
    url: "https://generativelanguage.googleapis.com/v1beta",
    model: "",
  },
  { name: "Özel API", protocol: "compatible", url: "", model: "" },
];
