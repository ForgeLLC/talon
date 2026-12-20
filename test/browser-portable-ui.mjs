import { chromium } from "playwright-core";
import { build } from "esbuild";
import assert from "node:assert/strict";
const bundle = await build({
  entryPoints: ["portable/desktop/browser-page.mjs"],
  bundle: true,
  minify: true,
  write: false,
  platform: "node",
  format: "esm",
  target: "node22",
});
const { pageTool } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `
<label>City<input id="city" required></label>
<label>Day<input type="date"></label>
<input type=password aria-label="Password">
<button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true')">Details</button>
<button type="button" aria-label="Unmute"></button>
<a href="/next">Next</a>
<div><table><thead><tr><th>ID</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>
<button type="button" onclick="this.disabled=true;document.querySelector('td').textContent='2'">Next page</button></div>
<div style="height:2000px"></div>`,
    }),
  );
  await page.goto("https://fixture.invalid/");
  let confirms = 0;
  const wc = {
    getURL: () => page.url(),
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: (world, [script]) => {
      assert.equal(world, 1001);
      return page.evaluate(script.code);
    },
  };
  const run = (action, extras = {}) =>
    pageTool(
      { action, ...extras },
      {
        wc,
        signal: new AbortController().signal,
        choose: (_, en) => en,
        fail: (key) => {
          throw Error(key);
        },
        alive: () => true,
        confirm: async () => {
          confirms++;
        },
      },
    );
  assert.match(await run("links"), /Next · https:\/\/fixture.invalid\/next/);
  assert.equal(JSON.parse(await run("focus")).fields[0].required, true);
  assert.equal(await page.evaluate(() => document.activeElement.id), "city");
  await run("fill", { label: "City", value: "Apostrophe ' quote \" % ğ" });
  assert.equal(
    await page.locator("#city").inputValue(),
    "Apostrophe ' quote \" % ğ",
  );
  await assert.rejects(run("fill", { label: "Password", value: "refused" }));
  await run("press", { label: "Details" });
  await run("apply", { label: "Day", date: "2027-01-30" });
  assert.equal(
    await page.locator("input[type=date]").inputValue(),
    "2027-01-30",
  );
  assert.equal(JSON.parse(await run("meeting")).meeting.mic, "Sessiz");
  assert.deepEqual(JSON.parse(await run("pages")).table.rows, [["1"], ["2"]]);
  await run("bottom");
  assert.ok(await page.evaluate(() => scrollY > 0));
  assert.equal(confirms, 7);
  console.log("Minified browser actions passed");
} finally {
  await browser.close();
}
