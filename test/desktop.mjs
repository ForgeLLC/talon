import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync, existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  console.log("Fixture", req.url);
  if (req.url === "/speech") {
    req.resume();
    res.end(JSON.stringify({ text: "Özel ses testi" }));
    return;
  }
  res.end(
    JSON.stringify({
      id: "test",
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: "Talon bağlantı testi geçti.",
          },
          finish_reason: "stop",
        },
      ],
    }),
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const probe = createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const testProfile = join(process.cwd(), "src-tauri", "target", "test-profile");
const child = spawn(
  process.env.TALON_TEST_BINARY ?? "src-tauri/target/debug/talon.exe",
  ["--test-memory"],
  {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: testProfile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
  },
);
let browser;
try {
  let endpoint;
  for (let n = 0; n < 40 && !browser; n++) {
    await delay(250);
    if (!endpoint) {
      const meta = await fetch("http://127.0.0.1:" + port + "/json/version", {
        signal: AbortSignal.timeout(2500),
      })
        .then((r) => r.json())
        .catch(() => null);
      const ws = meta?.webSocketDebuggerUrl;
      if (
        typeof ws !== "string" ||
        !ws.startsWith("ws://127.0.0.1:" + port + "/devtools/browser/")
      )
        continue;
      endpoint = ws;
    }
    browser = await chromium
      .connectOverCDP(endpoint, { timeout: 5000 })
      .catch(() => null);
  }
  assert(browser);
  const context = browser.contexts()[0];
  async function pageFor(splash) {
    for (let i = 0; i < 70; i++) {
      const match = context
        .pages()
        .find(
          (p) =>
            p.url().includes("tauri.localhost") &&
            p.url().includes("splash.html") === splash,
        );
      if (match) return match;
      await delay(50);
    }
    throw Error("Pencere bulunamadı: " + context.pages().map((p) => p.url()));
  }
  const p = await pageFor(false);
  const reduced = await p.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  async function checkLogo(replayed = false) {
    if (!reduced) {
      const logo = await pageFor(true).catch(async () => {
        await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("replay"));
        return pageFor(true);
      });
      try {
        await logo
          .locator("#stage canvas, #stage img.anchor")
          .first()
          .waitFor({ timeout: 4800 });
        console.log(
          "Açılış",
          (await logo.locator("#stage canvas").count()) ? "WebGL" : "SVG",
        );
        assert.equal(await logo.locator("body").innerText(), "");
        assert.equal(
          await logo
            .locator("body")
            .evaluate((el) => getComputedStyle(el).backgroundColor),
          "rgba(0, 0, 0, 0)",
        );
        await delay(220);
        await logo
          .screenshot({
            path: "test/intro.png",
            omitBackground: true,
            scale: "css",
          })
          .catch((e) => {
            if (!logo.isClosed()) throw e;
          });
        if (!logo.isClosed())
          await logo.waitForEvent("close", { timeout: 4000 });
      } catch (error) {
        // A late WebView attachment can miss the short splash. Check a fresh replay once.
        if (
          replayed ||
          !logo.isClosed() ||
          !(error instanceof Error) ||
          !/page, context or browser has been closed/.test(error.message)
        )
          throw error;
        await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("replay"));
        return checkLogo(true);
      }
    }
    await delay(1060);
  }
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => console.log(e.message));
  await checkLogo();
  await p.getByLabel("Çubuğu aç", { exact: true }).click();
  await p.getByLabel("Hızlı komut").waitFor();
  await p.getByLabel("Çubuğu küçült").click();
  await p.waitForFunction(() => innerWidth <= 235);
  await delay(475);
  await p.screenshot({
    path: "test/mini11.png",
    omitBackground: true,
    scale: "css",
  });
  await p.getByLabel("Çubuğu aç", { exact: true }).press("Enter");
  await p.waitForFunction(() => innerWidth > 400);
  await p.getByLabel("Mikrofon ayarları").click();
  await p.getByLabel("Giriş cihazı").waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await p.waitForFunction(() => innerHeight < 100);
  await delay(250);
  await p.screenshot({
    path: "test/bar.png",
    scale: "css",
    omitBackground: true,
  });
  const input = p.getByLabel("Hızlı komut");
  await input.fill("Önce aşağı kaydır sonra yukarı kaydır");
  await input.press("Enter");
  await p.getByText("Sırayla çalıştırılsın mı?").waitFor();
  await p.waitForFunction(() => innerHeight >= 250);
  await p.screenshot({
    path: "test/approval111.png",
    scale: "css",
    omitBackground: true,
  });
  await p.getByRole("button", { name: "Vazgeç" }).click();
  await p.locator(".answer").getByText("İptal edildi.").waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await input.fill("Şu an ekranda ne görüyorsun?");
  await input.press("Enter");
  await p
    .locator(".answer")
    .getByText(/Ekran (paylaşımı|izni) kapalı/)
    .waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await input.fill("Sistem bilgilerini göster");
  await p.getByRole("button", { name: "Görev geçmişi", exact: true }).click();
  await p.getByText("Sıraya ekle", { exact: true }).click();
  await p.getByRole("button", { name: "Görev geçmişi", exact: true }).click();
  await p.getByText("Sırada", { exact: true }).waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await p.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    }),
  );
  await p.getByLabel("Sesli komut", { exact: true }).click();
  await p.getByText(/Mikrofon izni reddedildi/).waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  if (existsSync("src-tauri/target/test-speech.wav")) {
    await p.evaluate(async (wav) => {
      const ctx = new AudioContext();
      const audio = await ctx.decodeAudioData(
        Uint8Array.from(atob(wav), (c) => c.charCodeAt(0)).buffer,
      );
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        value: async () => {
          await ctx.resume();
          const source = ctx.createBufferSource();
          source.buffer = audio;
          const out = ctx.createMediaStreamDestination();
          source.connect(out);
          source.start(ctx.currentTime + 0.18);
          return out.stream;
        },
      });
    }, readFileSync("src-tauri/target/test-speech.wav").toString("base64"));
    await p.getByLabel("Sesli komut").click();
    await p.getByLabel("Kaydı bitir").waitFor();
    await delay(1530);
    await p.screenshot({
      path: "test/listening.png",
      scale: "css",
      omitBackground: true,
    });
    await delay(1300);
    await p.getByLabel("Kaydı bitir").dispatchEvent("click");
    await p.locator(".answer").waitFor({ timeout: 25000 });
    console.log(await p.locator(".answer").innerText());
    await p.getByText(/mantıksal işlemci/).waitFor();
    await delay(250);
    await p.screenshot({
      path: "test/answer.png",
      scale: "css",
      omitBackground: true,
    });
    await p.getByLabel("Yanıtı gizle").click();
    await delay(300);
  }
  await p.getByLabel("Hızlı komut").fill("İş yükü");
  await p.getByLabel("Hızlı komut").press("Enter");
  await p.getByText("Bekleyen işlem yok.").waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await p.getByLabel("Hızlı komut").fill("Sistem bilgilerini göster");
  await p.getByLabel("Hızlı komut").press("Enter");
  await p.getByText(/mantıksal işlemci/).waitFor();
  await p.getByLabel("Yanıtı gizle").click();
  await delay(250);
  await p.getByLabel("Tam arayüze geç").click();
  await p.getByLabel("Yeni sohbet").click();
  await p.getByText("Bugün ne yapalım?").waitFor();
  await p.getByLabel("Yüzen çubuğa geç").click();
  await p.getByLabel("Çubuğu aç", { exact: true }).click();
  await p.getByLabel("Tam arayüze geç").click();
  await p.locator(".scene.ready canvas, .anchor img").first().waitFor();
  await delay(650);
  await p.screenshot({ path: "test/home.png", scale: "css", type: "png" });
  const theme = async (name) => {
    if ((await p.locator("html").getAttribute("data-theme")) !== name)
      await p.getByLabel(/^Tema değiştir/).click();
    await p.waitForFunction(
      (n) => document.documentElement.dataset.theme === n,
      name,
    );
    await delay(300);
  };
  await theme("dark");
  await p.getByLabel("Türkçe / English").click();
  await p.getByText("What shall we do today?").waitFor();
  assert.equal(
    await p.evaluate(
      async () =>
        (await window.__TAURI_INTERNALS__.invoke("preferences")).language,
    ),
    "en",
  );
  await delay(400);
  await p.screenshot({ path: "test/english.png", scale: "css" });
  await p.getByLabel("Settings", { exact: true }).click();
  await p.getByText("Appearance", { exact: true }).first().waitFor();
  await delay(400);
  await p.screenshot({ path: "test/english-settings.png", scale: "css" });
  await p.getByLabel("Close settings").click();
  await p.getByLabel("Türkçe / English").click();
  await p.getByText("Bugün ne yapalım?").waitFor();
  await theme("light");
  await p.screenshot({ path: "test/light.png", scale: "css" });
  await p.getByLabel("Ayarlar", { exact: true }).click();
  await p.getByRole("tab", { name: "Görünüm" }).waitFor();
  await p.screenshot({ path: "test/studio.png", scale: "css" });
  await p.getByRole("tab", { name: "Yerel araçlar", exact: true }).click();
  await p.getByText(/Başlangıç rehberi/).click();
  await p.getByLabel(/“Aşağı kaydır” yaz/).fill("Aşağı kaydır");
  await p.getByText("Komutu dene", { exact: true }).click();
  await p.getByText("Bir sayfa aşağı kaydırma tanındı.").waitFor();
  await p.getByText("Ollama, LM Studio ve Whisper’ı denetle").click();
  await p.getByText("Yerel tarama tamamlandı.").waitFor({ timeout: 10000 });
  await p.screenshot({ path: "test/local-lab.png", scale: "css" });
  assert.equal(
    await p.evaluate(async () => {
      const api = window.__TAURI_INTERNALS__.invoke;
      const original = {
        offline: false,
        hello: false,
        ...(await api("preferences")),
      };
      try {
        await api("set_preferences", {
          value: { ...original, operation: "preview" },
          dockChanged: false,
        });
        if ((await api("operation_mode")) !== "preview") return false;
        try {
          await api("navigate", { action: "invalid" });
          return false;
        } catch (e) {
          return String(e).includes("çalışma kipinde");
        }
      } finally {
        await api("set_preferences", { value: original, dockChanged: false });
      }
    }),
    true,
  );
  for (const name of [
    "Bilgisayar",
    "Belgeler",
    "Bağlantılar",
    "İş verileri",
    "Otomasyon",
    "Mikrofon",
    "Seslendirme",
    "Türkçe testi",
    "Ekran",
    "İzinler",
    "Hafıza",
    "İş akışları",
    "İndirmeler",
    "Tanılama",
  ]) {
    await p.getByRole("tab", { name, exact: true }).click();
    if (
      [
        "Bilgisayar",
        "Belgeler",
        "Bağlantılar",
        "İş verileri",
        "Otomasyon",
      ].includes(name)
    ) {
      await p
        .locator(".studioScroll > [role=tabpanel][data-state=active]")
        .locator("button, input, select")
        .first()
        .waitFor({ state: "attached" });
      await p.screenshot({
        path: "test/module-" + name + ".png",
        scale: "css",
      });
    }
    await p
      .locator(".studio [role=tabpanel][data-state=active]")
      .first()
      .waitFor();
  }
  await p.getByRole("tab", { name: "Otomasyon" }).click();
  await p.getByText("İş akışı hatırlatıcısı").waitFor();
  const heatSection = p.getByText("Yerel model ve sıcaklık", { exact: true });
  await heatSection.focus();
  await p.keyboard.press("Enter");
  await p.keyboard.press("Tab");
  assert.equal(
    await p
      .getByLabel(/Boş RAM alt sınırı/)
      .evaluate((el) => document.activeElement === el),
    true,
  );
  await p.keyboard.press("Shift+Tab");
  await p.keyboard.press("Enter");
  const duplicate = await p.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__.invoke;
    const arg = { id: "a".repeat(64), kind: "Yazdırma", op: "hold" };
    await api("outcomes", arg);
    try {
      await api("outcomes", arg);
      return false;
    } catch {
      await api("outcomes", { ...arg, op: "done" });
      return true;
    }
  });
  assert.ok(duplicate);
  const temp = mkdtempSync(join(tmpdir(), "talon-parallel-"));
  const files = ["Birinci", "Ikinci"].map((label) => {
    const path = join(temp, label + ".txt");
    writeFileSync(path, "Firma: " + label + "\n20.01.2026");
    return path;
  });
  try {
    const rows = await p.evaluate(
      async ([path, parallel]) =>
        (
          await window.__TAURI_INTERNALS__.invoke("office_run", {
            request: { op: 61, path, parallel, other: "", arg: "" },
          })
        ).rows,
      files,
    );
    assert.match(rows.join(" "), /Belge 1 .*Birinci.*Belge 2 .*Ikinci/u);
  } finally {
    files.forEach((file) => unlinkSync(file));
    rmdirSync(temp);
  }
  const integration = await p.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__.invoke;
    const office = await api("office_run", {
      request: { op: 70, path: "", other: "", arg: "" },
    });
    const data = {
      plan: { name: "Test", steps: [{ tool: "question", when: "always" }] },
      index: 0,
      verify: false,
      answer: null,
    };
    await api("workflow_save", { data });
    await api("workflow_save", { data });
    let conflict = false;
    try {
      await api("workflow_save", { data, expected: { ...data, index: 1 } });
    } catch {
      conflict = true;
    }
    if (!conflict) throw Error("Eski akış engellenmedi");
    await api("workflow_save", { data, expected: data });
    const revisions = (await api("routine_info")).revisions.length;
    await api("routine_watch", {
      kind: "time",
      value: String(Math.floor(Date.now() / 1000) + 600),
    });
    const entries = await api("routine_library", {
      action: "save",
      id: 0,
      version: 0,
      data: {
        name: "Saat testi",
        title: "Belge",
        app: "Test",
        script: "göster | Kaydet",
      },
    });
    const configured = await api("routine_info");
    await api("routine_watch", {
      kind: "time",
      value: String(Math.floor(Date.now() / 1000) + 2),
      binding: [entries[0].id, entries[0].version],
    });
    const watchers = (await api("routine_info")).watches;
    if (watchers.length !== 2) throw Error("Koşullar kayboldu");
    await new Promise((r) => setTimeout(r, 2200));
    const due = await api("routine_tick");
    if (
      due?.routine !== entries[0].id ||
      due?.revision !== entries[0].version ||
      due?.id !== watchers[0][2] ||
      (await api("routine_tick"))?.id !== due.id
    )
      throw Error("Bekleyen koşul kayboldu");
    await api("routine_watch", { kind: "consume", value: String(due.id) });
    if (await api("routine_tick")) throw Error("Tekrarlanan koşul");
    await api("routine_watch", { kind: "remove", value: String(due.id) });
    await api("routine_watch", { kind: "off", value: "" });
    return { office: !!office.rows, revisions, kind: configured.watch[0] };
  });
  assert.deepEqual(integration, { office: true, revisions: 1, kind: "time" });
  await p.getByRole("tab", { name: "Otomasyon", exact: true }).click();
  await p.getByText("Türkçe metin ve komut denemesi").click({ timeout: 12000 });
  await p.locator("#dictation-test").fill("Iğdır İstanbul şğçöüİı");
  await p
    .locator(".studio")
    .getByLabel("Komut", { exact: true })
    .fill("harf kodla Ankara Bursa Çanakkale");
  await p.getByText("Yerel olarak dene").click();
  assert.equal(
    await p.locator("#dictation-test").inputValue(),
    "Iğdır İstanbul şğçöüİıABÇ",
  );
  console.log(
    "Office, sürüm, zamanlama, Türkçe metin ve çift işlem kontrolü geçti.",
  );

  await p.getByRole("tab", { name: "İzinler" }).click();
  await p
    .getByText(/Çevrimdışı kilit/)
    .first()
    .click();
  await p.getByRole("button", { name: "Kaydet", exact: true }).click();
  await p.locator(".studio").waitFor({ state: "detached" });
  assert.equal(
    (await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("preferences")))
      .offline,
    true,
  );
  await p.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("switch_space", { name: "work" }),
  );
  assert.equal(
    (await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("preferences")))
      .browser,
    false,
  );
  await p.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("switch_space", { name: "personal" }),
  );
  await p.getByLabel("Yüzen çubuğa geç").click();
  await p.getByLabel("Çubuğu aç", { exact: true }).click();
  await delay(650);
  await p.screenshot({
    path: "test/dock-light.png",
    scale: "css",
    omitBackground: true,
  });
  await theme("dark");
  await p.screenshot({
    path: "test/dock-dark.png",
    scale: "css",
    omitBackground: true,
  });
  await p.getByLabel("Tam arayüze geç").click();
  await p.locator(".scene.ready canvas").waitFor();
  await delay(500);
  await p.screenshot({ path: "test/dark.png", scale: "css" });
  await p.getByLabel("Animasyonu duraklat").click();
  await p.getByLabel("Animasyonu oynat").click();
  await p.getByLabel("Talon açılışını tekrar oynat").click();
  await checkLogo();
  await p.getByLabel("Geçmiş").click();
  await p.getByLabel("Kapat", { exact: true }).click();
  p.on("dialog", (dialog) => dialog.accept());

  await p.getByText("Sistem bilgilerini göster").click();
  await p.getByText(/mantıksal işlemci/).waitFor();
  await p.getByText("Model bağla").click();
  await p.getByLabel("Profil adı").fill("Talon Test");
  await p
    .getByLabel("API adresi")
    .fill("http://127.0.0.1:" + server.address().port + "/v1");
  await p.getByLabel("Model kimliği").fill("talon-test");
  await p.getByLabel("API anahtarı").fill("test-key");
  await p.getByText("Kaydet ve seç").click();
  await p.getByText("talon-test", { exact: true }).waitFor();
  assert.equal(
    await p.evaluate(async () => {
      const api = window.__TAURI_INTERNALS__.invoke;
      const [{ id, model, protocol, url }] = await api("profiles");
      const previous = await api("preferences");
      try {
        const request = {
          mode: "chat",
          localOnly: true,
          brain: { ticket: crypto.randomUUID(), url, model, protocol },
          messages: [{ role: "user", content: "Yerel karar testi" }],
          screen: { ocr: "Genel" },
        };
        await api("set_preferences", {
          value: { ...previous, captureEnabled: false },
          dockChanged: false,
        });
        const denied = await api("run", { id, request }).then(
          () => false,
          () => true,
        );
        if (!denied) throw Error("Kapalı ekran izni atlandı.");
        await api("set_preferences", {
          value: { ...previous, captureEnabled: true },
          dockChanged: false,
        });
        if (!Number.isInteger(await api("input_mark")))
          throw Error("Girdi doğrulanamadı.");
        const stale = await api("run", {
          id,
          request: {
            ...request,
            brain: { ...request.brain, model: "changed" },
          },
        }).then(
          () => false,
          () => true,
        );
        if (!stale) throw Error("Değişen model durdurulmadı.");
        const answer = await api("run", { id, request });
        if (answer.text !== "Talon bağlantı testi geçti.")
          throw Error(
            "Yerel karar isteği başarısız. " +
              (answer.error || "Beklenmeyen yanıt"),
          );
      } finally {
        await api("set_preferences", { value: previous, dockChanged: false });
      }
      const draft = (op, key = 0, text = "") =>
        api("drafts", { op, profile: id, key, text });
      const [{ key }] = await draft("save", 0, "Çığ şİ");
      return (
        (await draft("list")).length === 1 &&
        (await draft("open", key)) === "Çığ şİ" &&
        !(await draft("delete", key)).length &&
        (await api("resource_action", { action: "memory", model: "" })) > 0
      );
    }),
    true,
  );
  await p.getByRole("textbox").fill("Merhaba");
  await p.getByRole("textbox").press("Enter");
  await p
    .getByText("Talon bağlantı testi geçti.")
    .waitFor({ timeout: 25000 })
    .catch(async (error) => {
      console.log((await p.locator("body").innerText()).slice(-550));
      throw error;
    });
  await p.getByText("Model değiştir").click();
  await p.getByText("Test et").click();
  await p
    .getByText("Bağlantı doğrulandı.")
    .waitFor({ timeout: 19000 })
    .catch(async (e) => {
      console.log(await p.getByRole("status").innerText());
      throw e;
    });
  await p.getByRole("tab", { name: "Sesi metne çevir" }).click();
  await p
    .locator(".modal")
    .screenshot({ path: "test/speech.png", scale: "css" });
  await p.getByLabel("OAuth erişim belirteci").fill("dummy");
  await p.getByLabel("Ses tanıma modeli").selectOption("20");
  assert.equal(await p.getByLabel("API anahtarı").inputValue(), "");
  await p
    .getByLabel("Tam transkripsiyon adresi")
    .fill("http://127.0.0.1:" + server.address().port + "/speech");
  await p.getByLabel("Sunucudaki model kimliği").fill("voice-test");
  await p.getByText("Kaydet ve sesi bağla").click();
  await p.getByLabel("Ses profilini sil").waitFor();
  await p.getByRole("tab", { name: "Görev dağılımı" }).click();
  const voice = await p.getByLabel("Ses tanıma", { exact: true }).inputValue();
  assert.ok(voice);
  if (existsSync("src-tauri/target/test-speech.wav")) {
    await p.getByLabel("Kapat", { exact: true }).click();
    await p.getByLabel("Sesli komut").click();
    await p.getByLabel("Kaydı bitir").waitFor();
    await delay(1700);
    await p.getByLabel("Kaydı bitir").click();
    await p
      .waitForFunction(
        () => document.querySelector("textarea")?.value === "Özel ses testi",
        null,
        { timeout: 15000 },
      )
      .catch(async (error) => {
        console.log((await p.locator("body").innerText()).slice(-350));
        throw error;
      });
    await p.getByText("Model değiştir").click();
    await p.getByRole("tab", { name: "Görev dağılımı" }).click();
  }
  await p
    .getByLabel("Ekran analizi", { exact: true })
    .selectOption({ index: 1 });
  await p.waitForFunction(
    () =>
      document.querySelector('select[aria-label="Ekran analizi"]').value !== "",
  );
  await p.getByRole("tab", { name: "Sesi metne çevir" }).click();
  await p.getByLabel("Ses profilini sil").click();
  await p.getByLabel("Ses profilini sil").waitFor({ state: "detached" });
  await p.getByRole("tab", { name: "Modeller" }).click();
  await p.getByLabel("Profili sil").click();
  await p.getByLabel("Profili sil").waitFor({ state: "detached" });
  await p.getByRole("tab", { name: "Görev dağılımı" }).click();
  for (const label of ["Ses tanıma", "Ekran analizi", "Sohbet"])
    assert.equal(await p.getByLabel(label, { exact: true }).inputValue(), "");
  const assignments = await p.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("routes"),
  );
  assert.deepEqual(assignments, { speech: "", vision: "", chat: "" });
  const savedDock = await p.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const original = await invoke("preferences");
    await invoke("set_preferences", {
      value: { ...original, width: 730, edge: "right" },
      dockChanged: true,
    });
    await invoke("set_preferences", { value: original, dockChanged: false });
    const { width, edge } = await invoke("preferences");
    return { width, edge };
  });
  assert.deepEqual(savedDock, { width: 730, edge: "right" });
  console.log("Desktop OK");
} finally {
  if (browser) await browser.close();
  child.kill();
  server.close();
}
