import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import fs from "node:fs";
test("Bar · hareket, odak, iki adım, kesinti ve yerel OCR", async () => {
  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents: `
import {createRoot} from "react-dom/client";
import {FloatingBar} from "./src/FloatingBar";
import {options} from "./src/preferences";
import {askDock} from "./src/dockQuestion";
window.askDock=askDock;window.calls=[];window.confirm=()=>{throw Error("Tarayıcı onayı açıldı")};
window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
 calls.push([cmd,args]);
 if(cmd==="shortcut_ready")return "Ctrl + Alt + Space";
 if(cmd==="observe")return JSON.stringify(["Talon metin denemesi","[]"]);
 if(cmd==="navigate"&&window.stall)await new Promise(resolve=>window.finish=resolve);
 if(cmd==="navigate")return true;
 if(cmd==="try_alias")return false;
}};
const prefs=options.parse({browser:true,temporary:true,captureEnabled:true});
createRoot(document.getElementById("root")).render(<FloatingBar prefs={prefs} speech="" taskModel="" visionModel="" clear={()=>{}} cycle={()=>{}} send={()=>{throw "Model çağrısı beklenmiyordu."}}/>);
`,
    },
    write: false,
    bundle: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".css": "empty", ".svg": "dataurl" },
    plugins: [
      {
        name: "raw",
        setup(b) {
          b.onLoad({ filter: /\.svg$/ }, (a) =>
            a.suffix === "?raw"
              ? { contents: fs.readFileSync(a.path, "utf8"), loader: "text" }
              : undefined,
          );
        },
      },
    ],
  });
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--disable-webgl"],
  });
  try {
    for (const dpr of [1, 1.5, 2]) {
      const p = await browser.newPage({
        deviceScaleFactor: dpr,
        viewport: { width: 232, height: 56 },
        reducedMotion: dpr === 2 ? "reduce" : "no-preference",
      });
      p.setDefaultTimeout(3200);
      await p.route("**/*", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<html data-theme="dark"><body><div id="root"></div></body></html>',
        }),
      );
      await p.goto("http://localhost/");
      for (const f of ["style", "floating", "modern"])
        await p.addStyleTag({
          content: fs
            .readFileSync("src/" + f + ".css", "utf8")
            .replace('@import "tailwindcss";', ""),
        });
      await p.addScriptTag({ content: bundle.outputFiles[0].text });
      const opener = p.getByRole("button", { name: "Çubuğu aç", exact: true });
      await opener.waitFor();
      await p.waitForTimeout(510);
      const fit = async () =>
        assert(
          await p.locator(".capsule button").evaluateAll((items) =>
            items.every((i) => {
              let r = i.getBoundingClientRect();
              return (
                r.left >= -1 &&
                r.right <= innerWidth + 1 &&
                r.bottom <= innerHeight + 1 &&
                r.top >= -1
              );
            }),
          ),
        );
      await fit();
      await opener.press("Enter");
      await p.setViewportSize({ width: 622, height: 84 });
      await fit();
      const input = p.getByLabel("Hızlı komut");
      async function submit(value) {
        await input.fill(value);
        await input.press("Enter");
      }
      await p.evaluate(() => {
        window
          .askDock(
            "Duyulan işlemi doğrula\n" + "çok uzun bir komut ".repeat(100),
            () => (window.corrected = true),
          )
          .then((ok) => (window.approved = ok));
      });
      await p.setViewportSize({ width: 622, height: 258 });
      await p.getByText("Duyulan işlemi doğrula").waitFor();
      const edit = p.getByRole("button", { name: "Düzelt" });
      const bounds = await edit.boundingBox();
      assert(bounds.y >= 180 && bounds.y + bounds.height <= 252);
      await edit.click();
      await p.waitForFunction(
        () => window.corrected && window.approved === false,
      );
      await p.setViewportSize({ width: 622, height: 84 });
      await submit("Önce aşağı kaydır sonra yukarı kaydır");
      await p.setViewportSize({ width: 622, height: 258 });
      await p.getByRole("button", { name: "Onayla" }).click();
      await p.getByText(/2 \/ 2 adım/).waitFor();
      await p.getByLabel("Yanıtı gizle").click();
      await p.evaluate(() => (window.stall = true));
      await submit("Önce aşağı kaydır sonra yukarı kaydır");
      await p.getByRole("button", { name: "Onayla" }).click();
      await p.waitForFunction(() => window.finish != null);
      await p
        .locator(".talonToggle .anchor img, .talonToggle .nightMark")
        .waitFor();
      await p.getByLabel("Durdur", { exact: true }).click();
      await p.evaluate(() => window.finish());
      await p.waitForTimeout(120);
      assert.deepEqual(
        await p.evaluate(() =>
          calls.filter((c) => c[0] === "navigate").map((c) => c[1].action),
        ),
        ["down", "up", "down"],
      );
      await p.getByLabel("Ekran erişimi").click();
      await p.setViewportSize({ width: 622, height: 258 });
      await p.getByText("Yerel OCR", { exact: true }).click();
      await submit("Şu an ekranda ne görüyorsun?");
      await p.getByText("Talon metin denemesi").waitFor();
      assert.deepEqual(
        await p.evaluate(() =>
          calls.filter((c) => c[0] === "observe").map((c) => c[1].vision),
        ),
        [false],
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
});
