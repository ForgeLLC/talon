import { build } from "esbuild";
import { test } from "node:test";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
test("Ekran seçimi, onay bekleyen kaynak açma ve yerel metin çıktısı", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import {ScreenSettings} from "./src/ScreenSettings";
import {createRoot} from "react-dom/client";
import {useState} from "react";
import {options} from "./src/preferences";
window.calls=[];
window.__TAURI_INTERNALS__={invoke:async(cmd,arg)=>{
 calls.push([cmd,arg]);
 if(cmd==="sources")return [{key:"m:1",title:"Birinci"},{key:"m:2",title:"İkinci"},{key:"w:3",title:"Deneme"}];
 if(cmd==="read_tab")return {text:"Fiyat 73 TL",url:"https://example.org/items",title:"Deneme",fields:[]};
 if(cmd!=="open_research_source")throw Error("Beklenmeyen işlem");
}};
function App(){const [prefs,set]=useState(options.parse({browser:true,captureEnabled:true,offline:false}));return <ScreenSettings value={prefs} onChange={set}/>};
createRoot(document.getElementById("root")).render(<App/>);
`,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(3500);
    await p.setContent('<div id="root"></div>');
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    await p.getByText("Monitör ve pencereleri göster").click();
    await p.getByRole("button", { name: "İkinci" }).click();
    const source = p.getByLabel("Paylaşılacak kaynak");
    assert.equal(await source.inputValue(), "m:2");
    await source.selectOption("w:3");
    await p.getByText("Etkin sekmeyi ekle").click();
    await p.getByText("Kaynağı aç", { exact: true }).click();
    assert.deepEqual(await p.evaluate(() => calls.at(-1)), [
      "open_research_source",
      { url: "https://example.org/items" },
    ]);
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      p.getByText("Kaynaklı raporu indir").click(),
    ]);
    assert.equal(download.suggestedFilename(), "Talon-kaynaklar.txt");
    const txt = await fs.readFile(await download.path(), "utf8");
    assert(
      txt.includes("Fiyat 73 TL") && txt.includes("https://example.org/items"),
    );
  } finally {
    await b.close();
  }
});
