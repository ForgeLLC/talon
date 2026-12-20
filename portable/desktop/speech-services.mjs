import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { routeConfig } from "./speech-services.ts";
import { login } from "../../runtime/google-login.ts";
import { secure, stored, save, location } from "./provider-runtime.mjs";
import { receiptFetch } from "./receipts-store.mjs";
import { rm } from "node:fs/promises";
import { transcribe } from "../../runtime/stt.ts";
import { checkAudio } from "../../runtime/wav.ts";
import { speechRequest } from "./speech-services.ts";

async function transcribeOnce(input, ctx, post = fetch) {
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
    throw Error("speechService");
  }
}

export async function speechService(input, ctx, post = fetch) {
  const req = speechRequest.safeParse(input);
  if (!req.success) return ctx.fail("invalid");
  const { action, role, config } = req.data;
  if (!["saveRoute", "removeRoute", "inspectRoute", "routed"].includes(action))
    return transcribeOnce(req.data, ctx, post);
  const { home, safeStorage, confirm, choose, signal } = ctx;
  const file = (slot) => join(home, "speech-" + slot + ".enc");
  const read = async (slot) =>
    routeConfig.parse(
      JSON.parse(safeStorage.decryptString(await readFile(file(slot)))),
    );
  const describe = (p) =>
    p.target.model + " · " + p.target.url + " · " + p.target.protocol;
  if (action === "removeRoute") {
    await confirm(
      choose(
        "Ses rotasını ve anahtarını sil?",
        "Delete speech route and credential?",
      ) +
        " " +
        role,
    );
    signal.throwIfAborted();
    await rm(file(role), { force: true });
    return "";
  }
  if (!secure(safeStorage)) throw Error("vault");
  if (action === "inspectRoute") {
    try {
      return describe(await read(role));
    } catch (e) {
      if (e.code === "ENOENT") return "—";
      throw Error("vault");
    }
  }
  if (action === "saveRoute") {
    if (
      !config ||
      (config.useSaved
        ? !config.target.protocol.startsWith("stt-chirp-") || config.key
        : !config.key && !config.target.protocol.startsWith("stt-gateway-"))
    )
      throw Error("invalid");
    await confirm(
      choose(
        "Ses rotası ve anahtar şifreli kaydedilsin mi?",
        "Store the speech route and credential encrypted?",
      ) +
        " " +
        role +
        "\n" +
        describe(config),
    );
    signal.throwIfAborted();
    await save(file(role), safeStorage.encryptString(JSON.stringify(config)));
    return describe(config);
  }
  const primary = await read("primary").catch(() => {
    throw Error("profile");
  });
  const execute = (route) =>
    transcribeOnce(
      { ...route, type: "speechService", wav: req.data.wav },
      ctx,
      post,
    );
  try {
    return await execute(primary);
  } catch (error) {
    if (error.message !== "speechService" || signal.aborted || ctx.offline())
      throw error;
    const backup = await read("backup").catch(() => null);
    if (
      !backup ||
      (backup.target.url === primary.target.url &&
        backup.target.model === primary.target.model)
    )
      throw error;
    await confirm(
      choose(
        "Döküm başarısız. İlk istek ücretli olabilir. Yedek sağlayıcıyı incele?",
        "Transcription failed. The first request may be billed. Review fallback?",
      ) +
        "\n" +
        describe(backup),
    );
    signal.throwIfAborted();
    return execute(backup);
  }
}
