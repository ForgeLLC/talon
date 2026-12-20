import { z } from "zod";
import { credential, googlePrefix } from "../src/ModelOAuth.ts";
import { diagnosis, quota } from "./diagnostics.ts";
import { speechProfile } from "../src/speech.ts";
import { checkAudio } from "./wav.ts";
const schema = z.object({
  profile: speechProfile,
  key: z
    .string()
    .max(1200)
    .regex(/^[\x21-\x7e]*$/),
  request: z
    .object({ mode: z.literal("stt"), audio: z.string().max(2000000).base64() })
    .strict(),
});
const part = z.object({
  text: z.string().optional(),
  transcript: z.string().optional(),
});
const channel = z.object({ alternatives: z.array(part) });
const result = z.object({
  text: z.string().optional(),
  transcript: z.string().optional(),
  choices: z
    .array(z.object({ message: z.object({ content: z.string() }) }))
    .optional(),
  output_text: z.string().optional(),
  combinedPhrases: z.array(part).optional(),
  results: z
    .union([z.array(channel), z.object({ channels: z.array(channel) })])
    .optional(),
  outputs: z.array(part).optional(),
  steps: z.array(part.extend({ content: z.array(part).optional() })).optional(),
});
export async function transcribe(input: unknown, post: typeof fetch = fetch) {
  const { profile: p, key, request } = schema.parse(input);
  const audio = Buffer.from(request.audio, "base64");
  checkAudio(audio);
  const [, kind, lang] = p.protocol.split("-");
  if (kind !== "chirp" && key.startsWith(googlePrefix)) throw Error("policy");
  if (kind !== "gateway" && !key)
    return { error: "Bu servis için anahtar gerekli." };
  const url = new URL(p.url),
    form = new FormData(),
    file = new Blob([new Uint8Array(audio)], { type: "audio/wav" });
  const headers: Record<string, string> = {};
  let body: BodyInit = form;
  if (kind === "alibaba") {
    headers.Authorization = "Bearer " + key;
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      model: p.model,
      stream: false,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "input_audio",
              input_audio: { data: "data:audio/wav;base64," + request.audio },
            },
          ],
        },
      ],
    });
  } else if (kind === "deepgram") {
    headers.Authorization = "Token " + key;
    url.searchParams.set("model", p.model);
    url.searchParams.set("language", lang);
    body = file;
  } else if (kind === "assembly") {
    headers.Authorization = key;
    headers["X-AAI-Model"] = p.model;
    form.set("audio", file, "speech.wav");
  } else if (kind === "azure") {
    url.searchParams.set("api-version", "2025-10-15");
    headers["Ocp-Apim-Subscription-Key"] = key;
    form.set("audio", file, "speech.wav");
    form.set(
      "definition",
      JSON.stringify({ enhancedMode: { enabled: true, model: p.model } }),
    );
  } else if (kind === "chirp" || kind === "gemini") {
    headers["Content-Type"] = "application/json";
    if (kind === "chirp") {
      let bearer = key;
      if (key.startsWith(googlePrefix)) {
        const token = credential.parse(
          JSON.parse(key.slice(googlePrefix.length)),
        );
        const response = await post("https://oauth2.googleapis.com/token", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10000),
          body: new URLSearchParams({ ...token, grant_type: "refresh_token" }),
        });
        if (!response.ok)
          return {
            error:
              "Google OAuth yenilemesi reddedildi (HTTP " +
              response.status +
              "). Yetkiyi ve istemciyi kontrol edin.",
          };
        const grant = z
          .object({
            access_token: z
              .string()
              .min(1)
              .max(4096)
              .regex(/^[A-Za-z0-9._~+/=-]+$/),
            token_type: z.string().regex(/^Bearer$/i),
          })
          .parse(await response.json());
        bearer = grant.access_token;
      }
      headers.Authorization = "Bearer " + bearer;
      body = JSON.stringify({
        config: {
          autoDecodingConfig: {},
          languageCodes: [lang === "tr" ? "tr-TR" : "en-US"],
          model: p.model,
        },
        content: request.audio,
      });
    } else {
      headers["x-goog-api-key"] = key;
      body = JSON.stringify({
        model: p.model,
        store: false,
        input: [{ type: "audio", data: request.audio, mime_type: "audio/wav" }],
      });
    }
  } else {
    form.set("file", file, "speech.wav");
    if (kind === "scribe") {
      headers["xi-api-key"] = key;
      form.set("model_id", p.model);
      form.set("language_code", lang === "tr" ? "tur" : "eng");
    } else {
      if (key) headers.Authorization = "Bearer " + key;
      form.set("model", p.model);
      form.set("language", lang);
    }
  }
  const response = await post(url, {
    method: "POST",
    body,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    return {
      transient: [408, 429].includes(response.status) || response.status >= 500,
      quota: quota(response.headers) || undefined,
      error: diagnosis(null, response.status),
    };
  const reader = response.body?.getReader();
  if (!reader) throw Error("empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > 2000000) {
      await reader.cancel();
      throw Error("limit");
    }
    chunks.push(value);
  }
  const out = result.parse(JSON.parse(Buffer.concat(chunks).toString()));
  const lines = Array.isArray(out.results)
    ? out.results
    : out.results?.channels;
  const text = (
    out.text ||
    out.transcript ||
    out.output_text ||
    out.choices?.[0]?.message.content ||
    lines?.map((v) => v.alternatives[0]?.transcript).join(" ") ||
    (
      out.combinedPhrases ||
      out.outputs ||
      out.steps?.flatMap((s) => s.content ?? [s])
    )
      ?.map((v) => v.text || v.transcript)
      .join(" ") ||
    ""
  ).trim();
  return text && text.length <= 10000
    ? {
        text,
        ...(quota(response.headers) ? { quota: quota(response.headers) } : {}),
      }
    : { error: "Konuşma algılanamadı veya yanıt biçimi desteklenmiyor." };
}
