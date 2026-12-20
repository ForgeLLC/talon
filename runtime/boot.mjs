import { createPublicKey } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";
import { launch, start, validate } from "./release.mjs";

const home = dirname(fileURLToPath(import.meta.url)),
  current = dirname(home);
const key = createPublicKey(TALON_LOCAL_PUBLIC_KEY);
const stable = join(home, "previous");
if (process.argv[2] === "--check") {
  await validate(current, key, "stable");
  await validate(stable, key, "stable");
} else {
  const status = await launch(current, stable, key, "stable", start);
  await writeFile(
    join(home, "last-start.json"),
    JSON.stringify({ status, at: new Date().toISOString() }),
  ).catch(() => {});
}
