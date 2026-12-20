import { z } from "zod";
import { profile } from "./profile.ts";

export interface Routes {
  chat: string;
  task: string;
  vision: string;
  speech: string;
}
export const emptyRoutes: Routes = {
  chat: "",
  task: "",
  vision: "",
  speech: "",
};
const gateway = "http://127.0.0.1:8000/v1/audio/transcriptions";
export const catalog = [
  ["Google · Chirp 3", "chirp_3", "chirp", "", "Türkçe testinde en iyi"],
  [
    "Microsoft · MAI-Transcribe 2.5",
    "MAI-Transcribe-2.5",
    "azure",
    "",
    "Türkçe",
  ],
  [
    "Gemini · Transcribe 1",
    "gemini-transcribe-1",
    "gemini",
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    "Google AI",
  ],
  [
    "OpenAI · GPT Transcribe",
    "gpt-transcribe",
    "form",
    "https://api.openai.com/v1/audio/transcriptions",
    "Genel",
  ],
  [
    "Mistral · Voxtral Small 3",
    "voxtral-small-transcribe-3",
    "form",
    "https://api.mistral.ai/v1/audio/transcriptions",
    "Çok dilli",
  ],
  [
    "Mistral · Voxtral Mini 3",
    "voxtral-mini-transcribe-3",
    "form",
    "https://api.mistral.ai/v1/audio/transcriptions",
    "Çok dilli",
  ],
  [
    "ElevenLabs · Scribe v2",
    "scribe_v2",
    "scribe",
    "https://api.elevenlabs.io/v1/speech-to-text",
    "Çok dilli",
  ],
  [
    "ElevenLabs · Scribe v3",
    "scribe_v3",
    "scribe",
    "https://api.elevenlabs.io/v1/speech-to-text",
    "İngilizce önerisi",
  ],
  [
    "Deepgram · Nova-3",
    "nova-3",
    "deepgram",
    "https://api.deepgram.com/v1/listen",
    "Hız için en iyi",
  ],
  [
    "AssemblyAI · Universal 3.6 Pro",
    "universal-3-6-pro",
    "assembly",
    "https://sync.assemblyai.com/v1/transcribe",
    "Kısa komut",
  ],
  [
    "Together AI · Parakeet TDT 0.6B v3",
    "nvidia/parakeet-tdt-0.6b-v3",
    "form",
    "https://api.together.xyz/v1/audio/transcriptions",
    "Hız",
  ],
  [
    "Telnyx · Nova-3",
    "deepgram/nova-3",
    "form",
    "https://api.telnyx.com/v2/audio/transcriptions",
    "Hız",
  ],
  [
    "Groq · Whisper Large v3 Turbo",
    "whisper-large-v3-turbo",
    "form",
    "https://api.groq.com/openai/v1/audio/transcriptions",
    "Bulut",
  ],
  [
    "Whisper · Large v3 Turbo",
    "large-v3-turbo",
    "gateway",
    gateway,
    "Yerel sunucu",
  ],
  [
    "Qwen · Qwen3 ASR 1.7B",
    "Qwen/Qwen3-ASR-1.7B",
    "gateway",
    gateway,
    "Açık ağırlık",
  ],
  [
    "NVIDIA · Nemotron 3.5 Transcribe",
    "Nemotron-3.5-Transcribe-30B-A4B",
    "gateway",
    gateway,
    "Açık ağırlık",
  ],
  [
    "Salesforce · SOV-Transcribe-1",
    "SOV-Transcribe-1",
    "gateway",
    gateway,
    "Açık ağırlık",
  ],
  [
    "Alibaba · Fun-Realtime-ASR-preview",
    "Fun-Realtime-ASR-preview",
    "gateway",
    gateway,
    "İngilizce testinde en iyi",
  ],
  [
    "Gemini · 3.5 Transcribe",
    "gemini-3.5-transcribe",
    "gemini",
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    "Türkçe",
  ],
  [
    "Alibaba Cloud · Fun-ASR-Flash",
    "fun-asr-flash-2026-06-15",
    "alibaba",
    "",
    "Singapur",
  ],
  ["Özel ses sunucusu", "", "gateway", gateway, "OpenAI uyumlu"],
] as const;
export function speechLanguage(protocol: string) {
  return ["assembly", "azure", "gemini", "alibaba"].includes(
    protocol.split("-")[1],
  )
    ? "Otomatik"
    : protocol.slice(-2).toUpperCase();
}
export const speechProfile = profile
  .extend({ protocol: z.string().regex(/^stt-[a-z]+-(tr|en)$/) })
  .refine((p) => {
    const kind = p.protocol.split("-")[1];
    if (kind === "gateway") return true;
    if (
      !catalog.some(
        ([, model, k, url]) =>
          k === kind && model === p.model && (!url || p.url === url),
      )
    )
      return false;
    if (kind === "alibaba")
      return /^https:\/\/[a-z0-9-]{2,63}\.ap-southeast-1\.maas\.aliyuncs\.com\/compatible-mode\/v1\/chat\/completions$/.test(
        p.url,
      );
    if (kind === "azure")
      return /^https:\/\/[a-z0-9-]{2,64}\.cognitiveservices\.azure\.com\/speechtotext\/transcriptions:transcribe$/.test(
        p.url,
      );
    if (kind === "chirp")
      return /^https:\/\/([a-z0-9-]{2,32})-speech\.googleapis\.com\/v2\/projects\/[a-z0-9-]{3,63}\/locations\/\1\/recognizers\/_:recognize$/.test(
        p.url,
      );
    return true;
  });
export interface SpeechEntry extends z.infer<typeof speechProfile> {
  id: string;
}
