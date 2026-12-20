import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
test(
  "Stop during a pending meeting check suppresses stale speech and allows a new reply",
  { skip: !process.env.TALON_OVERLAY_CHROME },
  async (t) => {
    const { chromium } = await import("playwright-core");
    const dir = await mkdtemp(join(tmpdir(), "talon-playback-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = (name) => join(dir, name);
    await build({
      entryPoints: ["portable/desktop/ui.tsx"],
      bundle: true,
      jsx: "automatic",
      platform: "browser",
      outfile: path("ui.js"),
      alias: { "@tauri-apps/api/core": resolve("portable/desktop/invoke.ts") },
    });
    await copyFile("portable/desktop/index.html", path("index.html"));
    await copyFile("assets/mark-white.svg", path("mark.svg"));
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 820, height: 720 },
    });
    page.setDefaultTimeout(5000);
    await build({
      entryPoints: ["portable/desktop/studio.ts"],
      platform: "node",
      bundle: true,
      format: "esm",
      outfile: path("schema.mjs"),
    });
    const { studioSchema } = await import(
      pathToFileURL(path("schema.mjs")).href
    );
    await page.addInitScript((defaults) => {
      window.gate = "meeting";
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
        }
      };
      window.plays = 0;
      speechSynthesis.getVoices = () => [{ localService: true, lang: "en-US" }];
      speechSynthesis.speak = () => window.plays++;
      window.talon = {
        request: async (r) => {
          if (r.type === "speechStatus" && window.gate === "delay")
            return new Promise(
              (resolve) =>
                (window.release = () => resolve({ ok: true, value: "clear" })),
            );
          return {
            ok: true,
            value:
              r.type === "settings"
                ? {
                    installed: true,
                    language: "en",
                    dark: true,
                    studio: { ...defaults, quietMeetings: true },
                  }
                : r.type === "local"
                  ? "sample"
                  : r.type === "speechStatus"
                    ? window.gate
                    : "",
          };
        },
      };
    }, studioSchema.parse({}));
    await page.goto(pathToFileURL(path("index.html")).href);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Talon");
    await page.locator("textarea").first().fill("calculator");
    await click("Preview");
    await page.locator("article").getByText("sample").waitFor();
    await page.getByTitle("Read aloud", { exact: true }).click();
    await page.getByText("Meeting detected. Reply muted.").waitFor();
    assert.equal(await page.evaluate(() => window.plays), 0);
    await page.evaluate(() => (window.gate = "delay"));
    await page.getByTitle("Read aloud", { exact: true }).click();
    await page.waitForFunction(() => !!window.release);
    await page.getByTitle("Stop speech", { exact: true }).click();
    await page.evaluate(() => window.release());
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.equal(await page.evaluate(() => window.plays), 0);
    await page.evaluate(() => (window.gate = "clear"));
    await page.getByTitle("Read aloud", { exact: true }).click();
    await page.waitForFunction(() => window.plays === 1);
  },
);
