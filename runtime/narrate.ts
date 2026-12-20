import { z } from "zod";
import { profile } from "../src/profile.ts";
const schema = z.object({
  profile: profile.extend({ protocol: z.literal("tts-compatible") }),
  key: z
    .string()
    .max(1200)
    .regex(/^[\x21-\x7e]*$/),
  request: z
    .object({
      mode: z.literal("tts"),
      text: z.string().min(1).max(320),
      voice: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    })
    .strict(),
});
export async function narrate(raw: unknown, post: typeof fetch = fetch) {
  const { profile: p, key, request } = schema.parse(raw);
  const response = await post(p.url, {
    redirect: "error",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: JSON.stringify({
      model: p.model,
      input: request.text,
      voice: request.voice,
      response_format: "wav",
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body)
    return {
      error:
        "Seslendirme servisi isteği reddetti (HTTP " + response.status + ").",
    };
  let total = 0;
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((total += value.length) > 6000000) {
      await reader.cancel();
      throw Error("size");
    }
    chunks.push(value);
  }
  const data = Buffer.concat(chunks);
  if (
    data.toString("ascii", 0, 4) !== "RIFF" ||
    data.toString("ascii", 8, 12) !== "WAVE"
  )
    throw Error("wav");
  return { audio: data.toString("base64") };
}
