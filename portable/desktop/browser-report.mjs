import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { report } from "../../src/connectData.ts";
const origin = "chrome-extension://pfodpphkhfalmibdlndgldfcmjikijpn";
let active;
export function stopReport() {
  active?.close();
}
export async function openReport(signal, port = 48764) {
  signal.throwIfAborted();
  stopReport();
  const code = randomBytes(16).toString("hex");
  const proof = createHash("sha256").update(code).digest("hex");
  const expires = Date.now() + 90000;
  let timer,
    packet,
    remaining = 12;
  const server = createServer(
    {
      headersTimeout: 2000,
      requestTimeout: 8000,
      connectionsCheckingInterval: 500,
      maxHeaderSize: 4096,
    },
    async (req, res) => {
      const send = (status, body = "") => {
        res.writeHead(status, {
          "Content-Type": "text/plain",
          "Cache-Control": "no-store",
          Connection: "close",
          "Content-Length": body.length,
        });
        res.end(body);
      };
      const valid = () =>
        active === session &&
        !packet &&
        Date.now() < expires &&
        !signal.aborted;
      const headers = req.headersDistinct;
      const same = (key, value) =>
        headers[key]?.length === 1 && headers[key][0] === value;
      if (
        !valid() ||
        remaining-- <= 0 ||
        !same("origin", origin) ||
        !same("host", "127.0.0.1:" + server.address().port) ||
        req.method !== "POST" ||
        headers["transfer-encoding"]
      )
        return send(403);
      if (req.url === "/talon/v1/check" && same("content-length", "0"))
        return send(200, proof);
      if (
        req.url !== "/talon/v1/report" ||
        !Number.isSafeInteger(+req.headers["content-length"]) ||
        +req.headers["content-length"] > 4000000
      )
        return send(403);
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (input.code !== code || !valid()) return send(403);
        const data = report.parse(input.packet);
        if (
          !/^https?:$/.test(new URL(data.origin).protocol) ||
          (!data.table && !data.fields && !data.meeting)
        )
          return send(400);
        packet = JSON.stringify(data);
        send(200, "ok");
        server.close();
      } catch {
        send(400);
      }
    },
  );
  server.maxConnections = 4;
  server.maxRequestsPerSocket = 1;
  server.on("checkContinue", (req) => req.destroy());
  const session = {
    close() {
      if (active !== session) return;
      active = undefined;
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      packet = undefined;
      signal.removeEventListener("abort", stop);
    },
    receive() {
      if (!packet || Date.now() >= expires) throw Error("browser");
      const value = packet;
      session.close();
      return value;
    },
  };
  const stop = () => session.close();
  active = session;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    if (active !== session || signal.aborted) {
      server.close();
      throw Error("cancelled");
    }
    timer = setTimeout(stop, 90000);
    signal.addEventListener("abort", stop, { once: true });
    return { code, port: server.address().port };
  } catch (e) {
    stop();
    throw e;
  }
}
export function receiveReport() {
  if (!active) throw Error("browser");
  return active.receive();
}
