import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { createRequire } from "node:module";
test("Memory refuses insecure storage, requests approval and saves only protected values", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "talon-personal-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const out = join(home, "personal.cjs");
  await build({
    entryPoints: ["portable/desktop/personal.mjs"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: out,
    plugins: [
      {
        name: "shell",
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({
            path: "mock",
            namespace: "test",
          }));
          b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents:
              "export const app={}; export const safeStorage={isEncryptionAvailable:()=>globalThis.testUnlocked,getSelectedStorageBackend:()=>'fixture',encryptString:value=>Buffer.from(value).reverse(),decryptString:bytes=>bytes.reverse().toString()}",
          }));
        },
      },
    ],
  });
  const { personal } = createRequire(import.meta.url)(out);
  let approvals = 0;
  const request = (action, args = {}) =>
    personal(
      { action, ...args },
      {
        home,
        confirm: async () => {
          approvals++;
        },
        choose: (tr, en) => en,
        signal: new AbortController().signal,
        fail: (s) => {
          throw Error(s);
        },
      },
    );
  const value = "Only synthetic text";
  await assert.rejects(request("save", { value }), /keyring/);
  globalThis.testUnlocked = true;
  t.after(() => {
    delete globalThis.testUnlocked;
  });
  const [note] = JSON.parse(await request("save", { value }));
  assert.equal(approvals, 1);
  assert.equal(
    (await readFile(join(home, "notes.enc"))).includes(value),
    false,
  );
  assert.equal(JSON.parse(await request("list"))[0].value, value);
  assert.deepEqual(JSON.parse(await request("delete", { id: note.id })), []);
  assert.equal(approvals, 2);
});
