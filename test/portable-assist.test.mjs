import { generateKeyPairSync, sign } from "node:crypto";
import { readLines } from "../portable/desktop/reading.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  realpath,
  mkdtemp,
  rm,
  readFile,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import {
  obtain,
  selectPack,
  packStatus,
} from "../portable/desktop/whisper.mjs";
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "talon-verify-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return realpath(dir);
}
async function module(name) {
  const output = await build({
    entryPoints: ["portable/desktop/" + name + ".mjs"],
    platform: "node",
    bundle: true,
    write: false,
    format: "esm",
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(output.outputFiles[0].contents).toString("base64")
  );
}
test("Whisper resumes with a matching range and discards invalid bytes", async (t) => {
  const home = await fixture(t),
    signal = new AbortController().signal;
  const path = join(home, "file"),
    pack = {
      max: 100,
      digest: createHash("sha256").update("abcdef").digest("hex"),
    };
  await writeFile(path + ".part", "abc");
  await obtain(
    path,
    pack,
    "local",
    async (_, opts) => {
      assert.equal(opts.headers.Range, "bytes=3-");
      return new Response("def", {
        status: 206,
        headers: { "content-range": "bytes 3-5/6" },
      });
    },
    signal,
  );
  assert.equal(await readFile(path, "utf8"), "abcdef");
  await assert.rejects(
    obtain(path, pack, "local", async () => new Response("corrupt"), signal),
    /download/,
  );
  assert.equal(await readFile(path, "utf8"), "abcdef");
  await assert.rejects(readFile(path + ".part"), /ENOENT/);
  await assert.rejects(
    selectPack("turbo", { home, root: home, signal, offline: true }),
    /offline/,
  );
  assert.equal((await packStatus(home, home)).active, "base");
});
test("Partial download survives cancellation and a server ignoring Range restarts cleanly", async (t) => {
  const home = await fixture(t),
    path = join(home, "file"),
    abort = new AbortController();
  const pack = {
    max: 20,
    digest: createHash("sha256").update("ok").digest("hex"),
  };
  const send = async () => ({
    status: 200,
    ok: true,
    headers: new Headers(),
    body: (async function* () {
      yield Buffer.from("o");
      abort.abort();
      yield Buffer.from("k");
    })(),
  });
  await assert.rejects(obtain(path, pack, "local", send, abort.signal));
  assert.equal(await readFile(path + ".part", "utf8"), "o");
  await obtain(
    path,
    pack,
    "local",
    async () => new Response("ok"),
    new AbortController().signal,
  );
  assert.equal(await readFile(path, "utf8"), "ok");
});
test("Outcome journal persists interruptions and requires explicit verification", async (t) => {
  const home = await fixture(t),
    { audit, record } = await module("journal");
  await assert.rejects(
    record(home, "desktop", false, async () => {
      throw Error("lost");
    }),
    /lost/,
  );
  const [item] = JSON.parse(await audit(home, { action: "clearHistory" }));
  assert.equal(item.status, "uncertain");
  await assert.rejects(
    audit(
      home,
      { action: "verify", id: item.id },
      async () => {
        throw Error("cancelled");
      },
      (a) => a,
    ),
  );
  const [ok] = JSON.parse(
    await audit(
      home,
      { action: "verify", id: item.id },
      async () => {},
      (a) => a,
    ),
  );
  assert.equal(ok.status, "verified");
  assert.deepEqual(
    JSON.parse(await audit(home, { action: "clearHistory" })),
    [],
  );
});
test("Encrypted reference, changed target and no replace copy", async (t) => {
  const home = await fixture(t),
    { references } = await module("references");
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const target = join(home, "sample.txt"),
    folder = join(home, "another"),
    source = join(folder, "data.txt");
  await mkdir(folder);
  await writeFile(target, "sample");
  await writeFile(source, "copy");
  let selection = target;
  const call = (req) =>
    references(req, {
      home,
      safeStorage,
      signal: new AbortController().signal,
      confirm: async () => {},
      choose: (a) => a,
      pick: async () => selection,
    });
  const [row] = JSON.parse(await call({ action: "remember" }));
  selection = source;
  const copy = () => call({ action: "copyNear", id: row.id });
  await copy();
  assert.equal(await readFile(join(home, "data.txt"), "utf8"), "copy");
  await assert.rejects(copy(), /EEXIST/);
  await writeFile(target, "changed");
  await assert.rejects(copy(), /stale/);
  assert.equal(
    (await readFile(join(home, "references.enc"), "utf8")).includes(
      "sample.txt",
    ),
    false,
  );
});

test("OCR combines word boxes and normalizes top-left coordinates", () => {
  const size = { width: 100, height: 200 };
  assert.deepEqual(
    readLines(
      ["5 1 2 1 1 1 20 10 10 10 90 abc", "5 1 2 1 1 2 40 10 20 10 85 xyz"]
        .map((s) => s.replaceAll(" ", "\t"))
        .join("\n"),
      false,
      size,
    ),
    [{ text: "abc xyz", x: 0.2, y: 0.05, w: 0.4, h: 0.05 }],
  );
  assert.throws(() =>
    readLines('[{"text":"x","x":1,"y":0,"w":1,"h":1}]', true, size),
  );
});

test("The shared signed downloader verifies partial files, channel and signature before publishing", async (t) => {
  const home = await fixture(t);
  const result = await build({
    entryPoints: ["runtime/verified-download.ts"],
    platform: "node",
    format: "esm",
    bundle: true,
    write: false,
  });
  const { downloadVerified } = await import(
    "data:text/javascript;base64," +
      Buffer.from(result.outputFiles[0].contents).toString("base64")
  );
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const sha256 = createHash("sha256").update("verified").digest("hex");
  const name = sha256 + "-sample.gguf";
  const manifest = JSON.stringify({
    channel: "model",
    name: "sample.gguf",
    url: "https://example.invalid/sample.gguf",
    size: 8,
    sha256,
  });
  const params = {
    channel: "model",
    manifest,
    key: publicKey.export({ type: "spki", format: "pem" }),
    signature: sign(null, Buffer.from(manifest), privateKey).toString("base64"),
  };
  const dispatch = (patch = {}, signal) =>
    downloadVerified(JSON.stringify({ ...params, ...patch }), home, signal);
  await writeFile(join(home, name + ".part"), "verified");
  assert.ok((await dispatch({ channel: "stable" })).error);
  assert.ok((await dispatch({ manifest: manifest + " " })).error);
  await assert.rejects(dispatch({}, AbortSignal.abort()));
  assert.equal((await dispatch()).name, name);
  assert.equal(await readFile(join(home, name), "utf8"), "verified");
  assert.equal((await dispatch()).name, name);
});

test("The encrypted queue migrates legacy tasks and tracks interrupted steps", async (t) => {
  const home = await fixture(t),
    signal = new AbortController().signal;
  const { queue } = await module("queue");
  const vault = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "kwallet6",
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const old = await queue(
    home,
    { action: "add", text: "system, editor" },
    null,
    signal,
  );
  const { id } = JSON.parse(old).items[0];
  const invoke = (action, dispatch) =>
    queue(home, { action, id }, dispatch, signal, vault);
  await invoke("list");
  await assert.rejects(readFile(join(home, "tasks.json")), /ENOENT/);
  assert.equal(
    (await readFile(join(home, "tasks.enc"), "utf8")).includes("system"),
    false,
  );
  await assert.rejects(
    invoke("run", async (_, offset, checkpoint) => {
      assert.equal(offset, 0);
      await checkpoint(1, false);
      await checkpoint(1, true);
      throw Error("interrupted");
    }),
    /interrupted/,
  );
  const item = JSON.parse(await invoke("list")).items[0];
  assert.deepEqual(item.completed, ["observe"]);
  assert.equal(item.next, "editor");
  await assert.rejects(
    invoke("run", () => assert.fail()),
    /uncertain/,
  );
  assert.deepEqual(JSON.parse(await invoke("verify")).items, []);
});
