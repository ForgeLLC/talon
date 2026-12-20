import { transcribe } from "../../runtime/stt.ts";
import { checkAudio } from "../../runtime/wav.ts";
import { speechRequest } from "./speech-services.ts";

export async function speechService(
  input,
  { signal, choose, confirm, fail, offline },
  post = fetch,
) {
  const validate = () => {
    signal.throwIfAborted();
    if (offline()) throw Error("offline");
  };
  validate();
  const request = speechRequest.safeParse(input);
  if (!request.success) return fail("invalid");
  const { target, key, wav } = request.data;
  if (!key && !target.protocol.startsWith("stt-gateway-"))
    return fail("invalid");
  const data = Buffer.from(wav, "base64");
  try {
    checkAudio(data);
  } catch {
    return fail("wav");
  }
  const seconds = ((data.length - 44) / 32000).toFixed(2);
  await confirm(
    choose(
      "Yalnızca bu ses kaydı aşağıdaki adrese gönderilsin mi?",
      "Send only this recording to the following endpoint?",
    ) +
      "\n\n" +
      target.url +
      "\n" +
      target.model +
      " · " +
      seconds +
      " s · WAV",
  );
  validate();
  try {
    const response = await transcribe(
      { profile: target, key, request: { mode: "stt", audio: wav } },
      (url, options) => {
        validate();
        if (new URL(url).origin !== new URL(target.url).origin)
          throw Error("endpoint");
        return post(url, {
          ...options,
          signal: AbortSignal.any([signal, options.signal]),
          redirect: "error",
          credentials: "omit",
        });
      },
    );
    validate();
    if (!response.text) throw Error("empty");
    return response.text;
  } catch {
    validate();
    return fail("speechService");
  }
}
