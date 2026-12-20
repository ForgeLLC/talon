import { setTimeout as delay } from "node:timers/promises";
import { inspectPage, combine } from "../../extension/read.js";
import { approvedTarget } from "../../extension/target.js";

export function address(input) {
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.href.length <= 2048
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function readDocument({ action, origin }) {
  if (window.top !== window || location.origin !== origin)
    return { error: "origin" };
  if (action === "read")
    return { text: document.body.innerText.slice(0, 16000) };
  if (action === "links") {
    const links = [];
    for (const node of document.querySelectorAll("a[href]")) {
      if (links.length >= 80) break;
      if (
        !node.getClientRects().length ||
        getComputedStyle(node).visibility !== "visible"
      )
        continue;
      const link = new URL(node.href);
      if (
        link.protocol !== "https:" ||
        link.username ||
        link.password ||
        link.href.length > 512
      )
        continue;
      const label = (node.innerText || node.getAttribute("aria-label") || "")
        .trim()
        .slice(0, 120);
      if (label) links.push(label + " · " + link.href);
    }
    return { text: links.join("\n").slice(0, 16000) };
  }
  const before = scrollY;
  const goal = {
    top: 0,
    bottom: document.documentElement.scrollHeight,
    up: before - innerHeight * 0.8,
    down: before + innerHeight * 0.8,
  }[action];
  if (!Number.isFinite(goal)) return { error: "action" };
  scrollTo({ top: goal, behavior: "instant" });
  return { offset: scrollY };
}

export async function pageTool(
  req,
  { wc, signal, choose, confirm, fail, alive },
) {
  const url = address(wc.getURL());
  if (!url) fail("browser");
  const origin = new URL(url).origin;
  const check = () => {
    signal.throwIfAborted();
    if (
      !alive() ||
      wc.isDestroyed() ||
      wc.getURL() !== url ||
      wc.isLoadingMainFrame()
    )
      fail("browser");
  };
  const inspect = async (fn, params) => {
    check();
    // Only the three bundled functions below run in the isolated world.
    const code = "(" + fn.toString() + ")(" + JSON.stringify(params) + ")";
    const r = await wc.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
    if (!r || r.error) fail("browser");
    return r;
  };
  const action = req.action;
  if (["top", "bottom", "up", "down"].includes(action)) {
    const result = await inspect(readDocument, { action, origin });
    return "Y · " + Math.round(result.offset);
  }
  if (["fill", "press", "follow"].includes(action)) {
    const target = { kind: action, label: req.label, origin };
    const first = await inspect(approvedTarget, target);
    if (!first.token || (action === "fill" && !req.value)) fail("invalid");
    const review =
      action === "fill"
        ? choose(
            "Boş alana yaz? Sayfa anında kaydedebilir.",
            "Fill this empty field? The site may save immediately.",
          )
        : action === "press"
          ? choose(
              "Görüntüleme düğmesini etkinleştir?",
              "Activate display button?",
            )
          : choose("Bağlantıyı aç?", "Follow this link?");
    await confirm(
      [review, url, req.label, action === "fill" ? req.value : first.target]
        .filter(Boolean)
        .join("\n"),
    );
    const result = await inspect(approvedTarget, {
      ...target,
      token: first.token,
      value: req.value,
    });
    return result.destination || choose(result.done, "Action verified.");
  }
  const prompts = {
    read: choose("Sayfanın metnini oku?", "Read the page text?"),
    links: choose("Görünür bağlantıları listele?", "List visible links?"),
    watchMeeting: choose(
      "Mikrofon durumundaki değişimi en çok 30 saniye izle? Ses kaydedilmez.",
      "Wait up to 30 seconds for a microphone status change? No audio is recorded.",
    ),
    meeting: choose("Görüşme denetimlerini oku?", "Inspect meeting controls?"),
    table: choose("İlk tabloyu al?", "Extract the first table?"),
    pages: choose(
      "Sonraki sayfa düğmesini kullanarak en fazla 10 sayfa tara?",
      "Use Next Page to collect up to 10 pages?",
    ),
    scan: choose(
      "Form etiketlerini ve eksikleri oku?",
      "Read form labels and validation issues?",
    ),
    focus: choose("İlk form hatasına git?", "Focus the first invalid field?"),
    apply: choose(
      "Tarih seçilsin mi? Sayfa anında kaydedebilir.",
      "Set this date? The site may save immediately.",
    ),
  };
  if (!Object.hasOwn(prompts, action)) fail("invalid");
  if (action === "apply" && (!req.label || !req.date)) fail("invalid");
  await confirm(
    [
      prompts[action],
      url,
      req.frame,
      req.panel,
      action === "apply" ? req.label + " · " + req.date : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (action === "read" || action === "links") {
    const result = await inspect(readDocument, { action, origin });
    check();
    return url + "\n\n" + result.text;
  }
  const run = (method) =>
    inspect(inspectPage, {
      action: method,
      params: {
        origin,
        frameTitle: ["apply", "focus", "scan"].includes(method)
          ? req.frame
          : "",
        panel: method === "scan" ? req.panel : "",
        field: req.label,
        date: req.date,
      },
    });
  if (action === "pages" || action === "table") {
    let table;
    const seen = new Set();
    for (let n = 0; n < (action === "pages" ? 10 : 1); n++) {
      const page = await run("table");
      const key = JSON.stringify(
        page.rows.slice(page.heading).map((r) => r[(req.column ?? 1) - 1]),
      );
      if (seen.has(key)) break;
      seen.add(key);
      table = combine(table, page.rows, page.heading, req.column ?? 1);
      if (action === "table" || n === 9) break;
      const next = await run("advance");
      if (next.end) break;
    }
    check();
    return JSON.stringify({ origin, table });
  }
  if (action === "watchMeeting") {
    const prior = await run("meeting");
    check();
    const until = Date.now() + 30000;
    let current = prior;
    for (let i = 0; i < 10 && Date.now() < until; i++) {
      await delay(Math.min(3000, until - Date.now()), undefined, { signal });
      check();
      current = await run("meeting");
      check();
      if (current.mic !== prior.mic) break;
    }
    return JSON.stringify({ origin, meeting: current, previousMic: prior.mic });
  }
  const result = await run(action);
  check();
  if (action === "apply")
    return choose("Tarih doğrulandı", "Date verified") + " · " + result.date;
  return JSON.stringify(
    action === "meeting"
      ? { origin, meeting: result }
      : {
          origin,
          fields: result.fields,
          limited: result.limited,
          excludedFrames: result.excludedFrames,
        },
  );
}
