import { test } from "node:test";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { stamp, publish, launch } from "../runtime/release.mjs";
test("Önizleme öncesi yayını reddet, bozuk açılışta doğrulanmış kararlı sürüme dön", async () => {
  const root = await mkdtemp(join(tmpdir(), "talon-release-"));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  try {
    const dir = join(root, "preview"),
      prior = join(root, "stable");
    for (const folder of [dir, prior]) {
      await mkdir(join(folder, "engine"), { recursive: true });
      for (const name of [
        "Talon.exe",
        "engine/worker.cjs",
        "engine/download.cjs",
        "engine/node.exe",
      ])
        await writeFile(join(folder, name), name);
      await writeFile(
        join(folder, "talon.release.json"),
        JSON.stringify(
          await stamp(
            folder,
            "1.0.0",
            folder === dir ? "preview" : "stable",
            privateKey,
          ),
        ),
      );
    }
    const archive = join(root, "talon.zip");
    await writeFile(archive, "archive");
    const release = (stage, approval) =>
      publish(
        archive,
        "https://example.org/talon.zip",
        stage,
        privateKey,
        root,
        approval,
      );
    await assert.rejects(release("stable"));
    const approval = await release("preview");
    await assert.rejects(release("stable"));
    await assert.rejects(release("stable", "0".repeat(64)));
    await release("stable", approval);
    for (const stage of ["stable", "preview"]) {
      assert.equal(
        await readFile(join(root, stage + ".json"), "utf8"),
        await readFile(join(root, approval + "-" + stage + ".json"), "utf8"),
      );
    }
    const calls = [];
    assert.equal(
      await launch(dir, prior, publicKey, "preview", async (f) => {
        calls.push(f);
        return f === prior;
      }),
      "previous",
    );
    assert.deepEqual(calls, [dir, prior]);
    await writeFile(join(prior, "Talon.exe"), "changed");
    await assert.rejects(
      launch(dir, prior, publicKey, "preview", async () => false),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
