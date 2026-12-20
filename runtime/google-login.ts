import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { z } from "zod";
import { packGoogle, credential } from "../src/ModelOAuth.ts";
import { speechProfile } from "../src/speech.ts";

export async function login(
  input: unknown,
  browse: (url: string) => Promise<void> = openBrowser,
  post: typeof fetch = fetch,
) {
  const { config, client_id, client_secret } = credential
    .omit({ refresh_token: true })
    .extend({ config: speechProfile })
    .parse(input);
  if (!config.protocol.startsWith("stt-chirp-")) throw Error("profile");
  const state = randomBytes(32).toString("base64url"),
    verifier = randomBytes(48).toString("base64url");
  const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 });
  server.maxConnections = 8;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw Error("port");
    const redirect_uri = "http://127.0.0.1:" + address.port + "/";
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/cloud-platform",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      access_type: "offline",
      prompt: "consent",
      state,
    });
    const code = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("timeout")), 110000);
      timer.unref();
      server.on("request", (req, res) => {
        const path = req.url ?? "";
        if (
          !path.startsWith("/?") ||
          path.length > 8192 ||
          !URL.canParse(path, redirect_uri)
        ) {
          res.writeHead(400).end();
          return;
        }
        const u = new URL(path, redirect_uri);
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        if (
          req.method !== "GET" ||
          req.headers.host !== "127.0.0.1:" + address.port ||
          u.origin !== new URL(redirect_uri).origin ||
          u.pathname !== "/" ||
          u.searchParams.getAll("state").length !== 1 ||
          u.searchParams.getAll("code").length > 1 ||
          u.searchParams.get("state") !== state
        ) {
          res.writeHead(400).end();
          return;
        }
        const value = u.searchParams.get("code");
        clearTimeout(timer);
        res.end("Talon’a geri dönebilirsin.");
        if (u.searchParams.has("error") || !value || value.length > 4096)
          reject(Error("rejected"));
        else resolve(value);
      });
      browse("https://accounts.google.com/o/oauth2/v2/auth?" + params).catch(
        reject,
      );
    });
    const response = await post("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({
        code,
        client_id,
        ...(client_secret ? { client_secret } : {}),
        redirect_uri,
        code_verifier: verifier,
        grant_type: "authorization_code",
      }),
    });
    if (!response.ok) throw Error("token");
    const body = z
      .object({ refresh_token: z.string() })
      .parse(await response.json());
    return {
      packed: packGoogle(client_id, client_secret || "", body.refresh_token),
    };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
async function openBrowser(url: string) {
  const root = process.env.SystemRoot;
  if (!root) throw Error("root");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(join(root, "explorer.exe"), [url], {
      windowsHide: true,
      stdio: "ignore",
      detached: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
