import { createServer } from "node:http";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { access } from "node:fs/promises";

const origin = "chrome-extension://pfodpphkhfalmibdlndgldfcmjikijpn";
const host = "127.0.0.1";
const port = 48763;
let active;

export function isTransfer(text) {
  const command = text
    .trim()
    .toLowerCase()
    .replaceAll("i̇", "i")
    .replace(/[.!?]+$/u, "")
    .replace(/\s+/gu, " ");
  return /^(?:(?:önce )?indir,? (?:ve )?sonra aç,? (?:ama )?paylaşma|(?:first )?download,? then open,? without sharing)$/u.test(
    command,
  );
}

export function cancelChrome() {
  active?.stop();
}

function match(request, authority) {
  const { headersDistinct: headers, method, url, httpVersion } = request;
  const one = (key, value) =>
    headers[key]?.length === 1 && headers[key][0] === value;
  if (
    method !== "POST" ||
    httpVersion !== "1.1" ||
    !one("host", authority) ||
    !one("origin", origin) ||
    !one("content-length", "0") ||
    headers["transfer-encoding"] ||
    headers.expect
  )
    return;
  return /^\/talon\/v1\/(offer|claim)\/([a-f0-9]{32})$/u.exec(url);
}

// Ephemeral listener. The protocol accepts neither a URL nor a local path.
export async function startTransfer(
  signal,
  listenPort = port,
  lifetime = 60000,
) {
  signal.throwIfAborted();
  if (active) throw Error("chromeBusy");
  const code = String(randomInt(1000000)).padStart(6, "0");
  let binding,
    timeout,
    expires = 0,
    remaining = 100;
  const server = createServer(
    {
      maxHeaderSize: 4096,
      headersTimeout: 1000,
      requestTimeout: 1500,
      connectionsCheckingInterval: 250,
    },
    (request, response) => {
      const reject = () => {
        response.writeHead(403, { "Content-Length": 0, Connection: "close" });
        response.end();
      };
      if (
        active !== ticket ||
        signal.aborted ||
        performance.now() >= expires ||
        remaining-- <= 0
      ) {
        reject();
        stop();
        return;
      }
      const valid = match(request, host + ":" + server.address().port);
      if (!valid) return reject();
      const [, action, token] = valid;
      if (!binding && action === "offer") binding = token;
      if (binding !== token) return reject();
      const body = action + " " + code;
      response.writeHead(200, {
        "Content-Type": "text/plain",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
        Connection: "close",
      });
      response.end(body);
      if (action === "claim") stop(response.socket);
    },
  );
  function stop(except) {
    if (active !== ticket) return;
    active = undefined;
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    server.close();
    for (const socket of sockets) if (socket !== except) socket.destroy();
  }
  const sockets = new Set();
  const ticket = { stop };
  active = ticket;
  const abort = () => stop();
  server.maxConnections = 8;
  server.maxRequestsPerSocket = 1;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.setTimeout(1500, () => socket.destroy());
  });
  server.on("checkContinue", (req) => req.destroy());
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen({ host, port: listenPort, exclusive: true }, resolve);
    });
    server.on("error", abort);
    if (active !== ticket || signal.aborted) throw Error("cancelled");
    expires = performance.now() + lifetime;
    timeout = setTimeout(abort, lifetime);
    signal.addEventListener("abort", abort, { once: true });
    return { code, port: server.address().port };
  } catch (e) {
    stop();
    throw Error(
      signal.aborted || e.message === "cancelled" ? "cancelled" : "chromeBusy",
    );
  }
}

export async function chromeTool(req, { signal, choose, confirm, fail }) {
  if (req.type === "chrome" && req.action === "cancel") {
    cancelChrome();
    return choose(
      "Bekleyen Chrome kodu iptal edildi.",
      "Pending Chrome code cancelled.",
    );
  }
  if (req.type === "chrome" && req.action === "folder") {
    const folder = join(process.resourcesPath, "extension");
    try {
      const { shell } = await import("electron");
      await access(join(folder, "manifest.json"));
      if (await shell.openPath(folder)) return fail("chromeFolder");
    } catch {
      return fail("chromeFolder");
    }
    return choose(
      "Chrome’da chrome://extensions adresini aç. Geliştirici modunu açıp Paketlenmemiş öğe yükle ile bu klasörü seç.",
      "Open chrome://extensions, enable Developer mode, choose Load unpacked and select this folder.",
    );
  }
  if (
    !(req.type === "chrome" && req.action === "transfer") &&
    !(req.type === "local" && isTransfer(req.text))
  )
    return fail("invalid");
  const help = choose(
    "Chrome’da Talon uzantısında sekmeyi seç ve indirme bağlantısını bağla. Yalnızca kodlar eşleşirse indirmeyi onayla. Açma ayrıca onay ister.",
    "In the Talon Chrome extension, select the tab and link the download. Approve only if both codes match. Opening requires a separate review.",
  );
  if (req.preview) return help;
  await confirm(
    choose(
      "Chrome uzantısı için 60 saniyelik yerel indirme kodu oluşturulsun mu?",
      "Create a local download code for the Chrome extension for 60 seconds?",
    ) +
      "\n\n" +
      help,
  );
  const { code } = await startTransfer(signal);
  return "Chrome · " + code + " · 60 s\n" + help;
}
