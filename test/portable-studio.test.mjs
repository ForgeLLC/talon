import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), "talon-studio-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const outfile = join(home, "test-store.mjs");
  await build({
    entryPoints: ["portable/desktop/studio-store.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
  });
  return { ...(await import(pathToFileURL(outfile).href)), home };
}
const base = {
  name: "Ollama",
  url: "http://127.0.0.1:11434/v1",
  protocol: "compatible",
  model: "sample",
};
const custom = { label: "Work", target: base };
test("Studio keeps voice, privacy and named model choices across launches", async (t) => {
  const { readStudio, writeStudio, home } = await fixture(t);
  const defaults = await readStudio(home);
  assert.equal(defaults.history, true);
  assert.equal(defaults.offline, false);
  const settings = {
    ...defaults,
    profiles: [custom, { label: "Desk", target: { ...base, model: "desk" } }],
    preferred: "Work",
    offline: true,
    history: false,
    voice: {
      ...defaults.voice,
      profile: "headset",
      headset: { device: "test", threshold: 0.017 },
      pause: 800,
    },
    recognition: "tr",
    continuous: true,
  };
  await writeStudio(home, settings);
  assert.deepEqual(await readStudio(home), settings);
  assert.deepEqual((await readdir(home)).sort(), [
    "studio.json",
    "test-store.mjs",
  ]);
});
test("Invalid profiles cannot overwrite the last valid configuration or persist API keys", async (t) => {
  const { readStudio, writeStudio, home } = await fixture(t);
  const original = await writeStudio(home, { history: false, offline: true });
  for (const change of [
    { profiles: [custom, custom] },
    { profiles: [custom], preferred: "missing" },
    {
      profiles: [
        {
          ...custom,
          target: { ...base, url: "https://user:pass@example.org" },
        },
      ],
    },
    {
      profiles: [
        {
          ...custom,
          target: { ...base, url: "https://example.org?key=sample" },
        },
      ],
    },
    { profiles: [{ ...custom, target: { ...base, apiKey: "sample" } }] },
    { profiles: [{ ...custom, key: "sample" }] },
    { key: "sample" },
    { voice: { pause: 200 } },
    { offline: "false" },
  ])
    await assert.rejects(writeStudio(home, change));
  assert.deepEqual(await readStudio(home), original);
  assert.equal(
    (await readFile(join(home, "studio.json"), "utf8")).includes("sample"),
    false,
  );
});
test("Corrupt settings default to offline mode with history paused", async (t) => {
  const { readStudio, home } = await fixture(t);
  await writeFile(join(home, "studio.json"), "{");
  const settings = await readStudio(home);
  assert.equal(settings.offline, true);
  assert.equal(settings.history, false);
});
