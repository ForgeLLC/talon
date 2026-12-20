import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const port = 30000 + Math.floor(Math.random() * 20000);
const chrome = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--start-maximized"],
});
const tab = await chrome.newPage({ viewport: null });
await tab.route("http://127.0.0.1:18991/**", (route) =>
  route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: '<title>Talon Yerel Deneme</title><body style="font:68px Arial;height:4000px;padding:150px">Talon Deneme Ekranı<br><a href="#ok">Rehber</a></body>',
  }),
);
await tab.goto("http://127.0.0.1:18991/");
await tab.locator("body").click({ position: { x: 12, y: 12 } });
const child = spawn(
  process.env.TALON_TEST_BINARY ?? "src-tauri/target/debug/talon.exe",
  ["--test-memory"],
  {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER:
        process.cwd() + "/src-tauri/target/live-profile",
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
  },
);
let browser;
try {
  for (let n = 0; n < 40 && !browser; n++) {
    await delay(250);
    browser = await chromium
      .connectOverCDP("http://127.0.0.1:" + port, { timeout: 1200 })
      .catch(() => null);
  }
  assert(browser);
  await delay(3300);
  const p = browser.contexts()[0].pages()[0];
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => console.log(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 140));
  });
  const result = await p.evaluate(async () => {
    const call = window.__TAURI_INTERNALS__.invoke;
    const audio = await call("speak", { text: "Talon hazır." });
    const menu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(menu);
    return [audio.startsWith("UklG"), menu.defaultPrevented];
  });
  assert.deepEqual(result, [true, true]);
  console.log("TTS + menu OK");
  await p.getByLabel("Çubuğu aç", { exact: true }).click();
  const screen = await p.evaluate(async () => {
    const call = window.__TAURI_INTERNALS__.invoke;
    const fixture = (await call("sources")).find(
      (d) => d.key.startsWith("w:") && d.title.includes("Talon Yerel Deneme"),
    );
    if (!fixture) throw Error("Test penceresi bulunamadı");
    const text = await call("observe", { vision: false, source: fixture.key });
    const image = await call("observe", { vision: true, source: fixture.key });
    return [/deneme/i.test(text), image.startsWith("/9j/")];
  });
  assert.deepEqual(screen, [true, true]);
  console.log("OCR + JPEG OK");
  const isolated = process.argv.includes("--isolated");
  if (isolated) {
    await p.evaluate(async () => {
      const call = window.__TAURI_INTERNALS__.invoke;
      await call("set_preferences", {
        value: {
          ...(await call("preferences")),
          offline: true,
          hello: false,
          operation: "preview",
          browser: true,
        },
        dockChanged: false,
      });
    });
    await p.reload();
    await p.getByLabel("Çubuğu aç", { exact: true }).click();
    console.log(
      "Talon önizleme kipinde. Gezinme yalnız Playwright deneme sekmesinde.",
    );
  }

  await p.evaluate(
    async (clips) => {
      const ctx = new AudioContext();
      const decoded = await Promise.all(
        clips.map((w) =>
          ctx.decodeAudioData(
            Uint8Array.from(atob(w), (c) => c.charCodeAt(0)).buffer,
          ),
        ),
      );
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          await ctx.resume();
          const out = ctx.createMediaStreamDestination();
          window.playClips = () =>
            decoded.forEach((buffer, index) => {
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(out);
              source.start(ctx.currentTime + 0.55 + index * 3.7);
            });
          return out.stream;
        },
      });
    },
    [
      "Aşağı kaydır.",
      "Yukarı kaydır.",
      ...(isolated ? ["Bu mesajı gönder."] : []),
    ].map((n) =>
      readFileSync("src-tauri/target/" + n + ".wav").toString("base64"),
    ),
  );
  await p.getByLabel("Sürekli dinleme").click();
  await p.getByText("Sürekli dinliyor").waitFor();
  await tab.bringToFront();
  if (!isolated)
    execFileSync("pwsh", ["-NoProfile", "-File", "test/focus.ps1"], {
      windowsHide: true,
    });
  await p.evaluate(() => window.playClips());
  if (isolated) {
    await p
      .locator(".answer")
      .getByText(/Page Down/)
      .waitFor();
    await tab.keyboard.press("PageDown");
  }
  await tab
    .waitForFunction(() => scrollY > 100, null, { timeout: 5800 })
    .catch(async (e) => {
      console.log(await p.locator(".floating").innerText());
      throw e;
    });
  console.log("Chrome scroll down OK");
  if (isolated) {
    await p
      .locator(".answer")
      .getByText(/Page Up/)
      .waitFor();
    await tab.keyboard.press("PageUp");
  }
  if (!isolated)
    execFileSync("pwsh", ["-NoProfile", "-File", "test/focus.ps1"], {
      windowsHide: true,
    });
  await tab.waitForFunction(() => scrollY < 1, null, { timeout: 5800 });
  console.log("Chrome scroll up OK");
  if (!isolated)
    execFileSync("pwsh", ["-NoProfile", "-File", "test/focus.ps1"], {
      windowsHide: true,
    });
  await delay(350);
  if (isolated) await tab.getByText("Rehber", { exact: true }).click();
  else
    await p.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke("navigate", {
        action: "click",
        link: "rehber",
      }),
    );
  await tab.waitForFunction(() => location.hash === "#ok", null, {
    timeout: 2500,
  });
  console.log("Chrome link OK");
  if (!isolated) {
    const pointer = browser
      .contexts()[0]
      .pages()
      .find((v) => v.url().includes("pointer.html"));
    assert(pointer);
    await pointer.screenshot({
      path: "test/pointer.png",
      scale: "css",
      omitBackground: true,
    });
  }
  assert.deepEqual(screen, [true, true]);
  await p.bringToFront();
  if (isolated) {
    await p.getByText("Duyulan işlemi doğrula").waitFor({ timeout: 12000 });
    await p.waitForFunction(() => innerHeight >= 250);
    await p.screenshot({
      path: "test/voice-approval111.png",
      scale: "css",
      omitBackground: true,
    });
    await p.getByRole("button", { name: "Düzelt" }).click();
    await p.waitForFunction(() =>
      document.querySelector(".voiceBody input")?.value.includes("gönder"),
    );
    console.log("Sesli onay ve taslağa dönme geçti.");
  } else await p.getByLabel("Dinlemeyi durdur").dispatchEvent("click");
  await p.getByLabel("Hızlı komut").waitFor();
} finally {
  child.kill();
  if (browser) await browser.close().catch(() => {});
  await chrome.close();
}
