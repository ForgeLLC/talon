import { login } from "../../runtime/google-login.ts";
import { secure, stored, save, location } from "./provider-runtime.mjs";
import { receiptFetch } from "./receipts-store.mjs";
import { rm } from "node:fs/promises";
import { transcribe } from "../../runtime/stt.ts";
import { checkAudio } from "../../runtime/wav.ts";
import { speechRequest } from "./speech-services.ts";

export async function speechService(input, ctx, post = fetch) {
  const {
    signal,
    choose,
    confirm,
    fail,
    offline,
    home,
    safeStorage,
    browse,
    studio,
  } = ctx;
  const validate = () => {
    signal.throwIfAborted();
    if (offline()) throw Error("offline");
  };
  const request = speechRequest.safeParse(input);
  if (!request.success) return fail("invalid");

  const { target, wav, useSaved, action } = request.data;
  const chirp = target.protocol.startsWith("stt-chirp-");
  if ((action || useSaved) && !chirp) return fail("invalid");
  const remove = action === "googleForget";
  if (!remove) validate();
  const oauthPost = async (url, init) => {
    validate();
    if (url !== "https://oauth2.googleapis.com/token") throw Error("endpoint");
    return receiptFetch(
      home,
      studio ?? { history: false },
      "oauth",
      ctx.oauthTransport ?? fetch,
    )(url, {
      ...init,
      signal: AbortSignal.any([signal, init.signal]),
      redirect: "error",
      credentials: "omit",
    });
  };
  if (action) {
    await confirm(
      (remove
        ? choose(
            "Yerel Google oturumunu sil?",
            "Remove saved Google credentials?",
          )
        : choose(
            "Google Cloud yetkisi için tarayıcı açılsın ve yenileme bilgileri sistem kasasıyla korunsun mu?",
            "Open the browser for Google Cloud consent and store refresh credentials with system encryption?",
          )) +
        "\n" +
        target.url,
    );
    signal.throwIfAborted();
    const path = location(home, target, "secret");
    if (remove) {
      await rm(path, { force: true });
      return "removed";
    }
    if (!secure(safeStorage)) throw Error("vault");
    const { packed } = await login(
      {
        config: target,
        client_id: request.data.client,
        client_secret: request.data.secret || undefined,
      },
      async (url) => {
        validate();
        const destination = new URL(url);
        if (
          destination.origin !== "https://accounts.google.com" ||
          destination.protocol !== "https:" ||
          destination.username ||
          destination.password ||
          destination.pathname !== "/o/oauth2/v2/auth" ||
          destination.hash ||
          destination.searchParams.get("client_id") !== request.data.client
        )
          throw Error("endpoint");
        await browse(url);
      },
      oauthPost,
    ).catch(() => {
      throw Error("auth");
    });
    validate();
    await save(path, safeStorage.encryptString(packed));
    return "connected";
  }
  const key = useSaved ? await stored(target, ctx) : request.data.key;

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
      (useSaved ? "\nGoogle OAuth · oauth2.googleapis.com" : "") +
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
        if (useSaved && url === "https://oauth2.googleapis.com/token")
          return oauthPost(url, options);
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
