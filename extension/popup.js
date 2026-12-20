import { jiraIssue } from "./jira.js";
import { approvedTarget } from "./target.js";
let moves = [];
import {
  inspectPage,
  combine,
  downloadStatus,
  openableDownload,
} from "./read.js";
const el = (id) => document.getElementById(id);
const val = (id) => el(id).value.trim();
const storage = chrome.storage.session;
const get = () => storage.get(null);
async function current() {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}
const profile = (await get()).profile || crypto.randomUUID();
await storage.set({ profile });
el("profile").textContent = "Profil oturumu " + profile.slice(0, 6);
async function refresh() {
  const { pin } = await get();
  el("info").textContent = pin
    ? "Sekme " + pin.id + " · " + pin.origin
    : "Bir HTTP(S) sayfasını seçin. Veriler tarayıcı oturumu boyunca yerel tutulur.";
}
await refresh();
async function reset() {
  await storage.clear();
  await storage.set({ profile });
  await refresh();
}
let offer;
const localPermission = { origins: ["http://127.0.0.1/*"] };
async function signal(action, token) {
  if (!/^[a-f0-9]{32}$/u.test(token)) throw Error("Bağ geçersiz.");
  const response = await fetch(
    "http://127.0.0.1:48763/talon/v1/" + action + "/" + token,
    {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(1250),
    },
  );
  if (
    !response.ok ||
    Number(response.headers.get("Content-Length")) > 32 ||
    !response.headers.has("Content-Length")
  )
    throw Error("Komut alınamadı.");
  const result = await response.text();
  if (
    !result.startsWith(action + " ") ||
    !/^[0-9]{6}$/u.test(result.slice(action.length + 1))
  )
    throw Error("Komut doğrulanamadı.");
  return result.slice(action.length + 1);
}
async function verifyLink(pin, link) {
  if (
    !link ||
    pin?.binding !== link.binding ||
    link.until < Date.now() ||
    pin.profile !== profile
  )
    throw Error("Sesli bağlantıyı yeniden bağla.");
  const tab = await current();
  if (
    tab.id !== pin.id ||
    tab.incognito ||
    new URL(tab.url).origin !== pin.origin
  )
    throw Error("Bağlı sekmeye dön.");
  const [proof] = await chrome.scripting.executeScript({
    target: { tabId: pin.id, frameIds: [0] },
    func: inspectPage,
    args: [
      { action: "download", params: { origin: pin.origin, link: link.label } },
    ],
  });
  if (
    !proof?.documentId ||
    proof.frameId !== 0 ||
    proof.result?.url !== link.url ||
    proof.documentId !== link.documentId
  )
    throw Error("Sayfa veya bağlantı değişti. Tekrar bağla.");
}
let listening = false;
async function listen() {
  if (listening || document.hidden || el("arm").disabled) return;
  listening = true;
  try {
    const { pin, voiceLink: link } = await get();
    el("disarm").hidden = !link;
    if (!link || link.binding !== pin?.binding || link.until < Date.now()) {
      offer = undefined;
      el("voiceClaim").hidden = true;
      el("voiceState").textContent = link ? "Bağlantı süresi doldu." : "";
      return;
    }
    const label = "Bağlı · " + link.label;
    if (!offer) el("voiceState").textContent = label + " · Komut bekleniyor.";
    if (offer?.until > Date.now() && offer.token === link.token) return;
    el("voiceClaim").hidden = true;
    offer = undefined;
    const tab = await current();
    if (
      tab.id !== pin.id ||
      new URL(tab.url).origin !== pin.origin ||
      !(await chrome.permissions.contains(localPermission))
    )
      return;
    const code = await signal("offer", link.token);
    await verifyLink(pin, link);
    if ((await get()).voiceLink?.token !== link.token) return;
    offer = { token: link.token, code, until: Date.now() + 60000 };
    el("voiceState").textContent =
      label +
      " · İndir ve incele · " +
      code +
      " · Kod Talon ile aynıysa onayla.";
    el("voiceClaim").hidden = false;
    el("voiceClaim").scrollIntoView({ block: "center" });
  } catch {
    if (!offer) el("voiceClaim").hidden = true;
  } finally {
    listening = false;
  }
}
void listen();
setInterval(listen, 1500);
let approvedFile;
async function run(action, expected) {
  if (action === "disarm") {
    await storage.remove("voiceLink");
    offer = undefined;
    el("voiceClaim").hidden = true;
    el("voiceState").textContent = "";
    return "Sesli bağlantı çözüldü.";
  }
  if (
    action === "reportSend" &&
    !(await chrome.permissions.request(localPermission))
  )
    throw Error("Yerel kanal izni gerekli.");
  const voice = action === "voiceClaim";
  const arm = action === "arm";

  const transfer = action === "transfer" || voice || arm;
  if (transfer) action = "download";
  const prior = approvedFile;
  approvedFile = undefined;
  el("openFile").hidden = true;
  if (
    (transfer || (action === "reviewOpen" && !expected)) &&
    !(await chrome.permissions.request({
      ...(arm ? localPermission : {}),
      permissions: ["downloads", "downloads.open"],
    }))
  )
    throw Error("Aktarım veya dosya açma izni verilmedi.");
  if (action === "forget") {
    await reset();
    return "Sekme bağı kaldırıldı.";
  }
  if (action === "group") {
    const tabs = (
      await chrome.tabs.query({ highlighted: true, currentWindow: true })
    ).filter((t) => !t.pinned && !t.incognito && t.groupId === -1);
    if (!tabs.length || !val("groupName"))
      throw Error("Sabitlenmemiş ve gruplandırılmamış sekme seçin.");
    const id = await chrome.tabs.group({ tabIds: tabs.map((t) => t.id) });
    await chrome.tabGroups.update(id, { title: val("groupName") });
    return tabs.length + " sekme gruplandı.";
  }
  if (
    !transfer &&
    action === "download" &&
    !(await chrome.permissions.request({ permissions: ["downloads"] }))
  )
    throw Error("İndirme izni verilmedi.");
  const tab = await current(),
    url = new URL(tab.url);
  if (!/^https?:$/.test(url.protocol) || tab.incognito)
    throw Error("Bu sayfa desteklenmiyor.");
  if (action === "pin") {
    await reset();
    await storage.set({
      pin: {
        id: tab.id,
        origin: url.origin,
        profile,
        binding: crypto.randomUUID(),
      },
    });
    await refresh();
    return "Sekme bağlandı.";
  }
  const state = await get(),
    pin = state.pin;
  if (
    !pin ||
    tab.id !== pin.id ||
    url.origin !== pin.origin ||
    profile !== pin.profile
  )
    throw Error("Seçilen sekmeye geri dönün.");
  async function validatePin() {
    const [active, saved] = await Promise.all([current(), get()]);
    if (
      !pin.binding ||
      saved.pin?.binding !== pin.binding ||
      active.id !== pin.id ||
      new URL(active.url).origin !== pin.origin
    )
      throw Error("Sekme bağı değişti. Sekmeyi yeniden seçin.");
  }
  await validatePin();
  if (["fill", "press", "follow"].includes(action)) {
    const label = val("targetLabel");
    const value = action === "fill" ? el("targetText").value : "";
    const input = { origin: pin.origin, kind: action, label };
    const first = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: approvedTarget,
      args: [input],
    });
    const candidate = first[0]?.result;
    const documentId = first[0]?.documentId;
    if (!candidate?.token || !documentId)
      throw Error(candidate?.error || "Belge doğrulanamadı.");
    const effect = {
      fill: "Metni yaz · " + value,
      press: "Görüntüleme düğmesine bas",
      follow: "Bağlantıya git · " + candidate.target,
    }[action];
    if (
      !confirm(
        pin.origin +
          "\n" +
          label +
          "\n" +
          effect +
          "\nSayfa işlemi hemen kaydedebilir. Devam edilsin mi?",
      )
    )
      return "İptal edildi.";
    async function verify() {
      const active = await current(),
        binding = (await get()).pin;
      if (
        !binding ||
        binding.binding !== pin.binding ||
        binding.profile !== profile ||
        binding.id !== tab.id ||
        binding.origin !== pin.origin ||
        active.id !== tab.id ||
        new URL(active.url).origin !== pin.origin
      )
        throw Error("Sekme izni değişti.");
      return active;
    }
    await verify();
    el("targetText").value = "";
    const [response] = await chrome.scripting
      .executeScript({
        target: { tabId: tab.id, documentIds: [documentId] },
        func: approvedTarget,
        args: [{ ...input, token: candidate.token, value }],
      })
      .catch(() => []);
    if (response?.result?.error) throw Error(response.result.error);
    if (action === "follow") {
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const active = await verify();
        if (active.url === candidate.target && active.status === "complete")
          return "Bağlantının adresi doğrulandı.";
      }
    } else {
      await verify();
      if (response?.result?.done) return response.result.done;
    }
    throw Error("Sonuç belirsiz. Yeniden denemeden önce sayfayı kontrol edin.");
  }
  if (action === "jira" || action === "transition") {
    const change = action === "transition";
    const selected = change ? moves[el("transitions").selectedIndex] : null;
    if (
      change &&
      (!selected || selected.origin !== pin.origin || selected.tab !== tab.id)
    )
      throw Error("Önce geçişleri getir.");
    if (change) {
      if (selected.required.length || selected.screen)
        throw Error(
          "Jira içinde tamamla · " +
            (selected.required.join(", ") || "Geçiş formu gerekli"),
        );
      if (
        !confirm(
          pin.origin +
            " · " +
            selected.issue +
            "\n" +
            selected.name +
            " → " +
            selected.target +
            "\nGörev durumu değiştirilsin mi?",
        )
      )
        return "İptal edildi.";
    }
    await validatePin();
    moves = [];
    el("transitions").replaceChildren();
    const [reply] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      func: jiraIssue,
      args: [pin.origin, selected],
    });
    const result = reply?.result;
    if (!result || result.error)
      throw Error(result?.error || "Sonuç belirsiz. Jira'yı kontrol et.");
    if (change) return result.done;
    moves = result.transitions.map((t) => ({
      ...t,
      tab: tab.id,
      origin: pin.origin,
    }));
    for (const m of moves)
      el("transitions").add(
        new Option(
          m.name +
            " → " +
            m.target +
            (m.required.length ? " · " + m.required.join(", ") : ""),
        ),
      );
    return (
      moves.length +
      " geçiş · Zorunlu alanlar ve ekranlı geçişler Jira'da tamamlanır."
    );
  }
  if (["check", "reveal", "reviewOpen", "openFile"].includes(action)) {
    if (
      expected &&
      (expected.id !== state.download?.id || expected.binding !== pin.binding)
    )
      throw Error("İndirme değişti. Tekrar incele.");
    if (state.download?.binding !== pin.binding)
      throw Error("Bu sekmede izlenen indirme yok.");
    if (!(await chrome.permissions.contains({ permissions: ["downloads"] })))
      throw Error("İndirme izni kaldırıldı.");
    const [d] = await chrome.downloads.search({ id: state.download.id });
    await validatePin();
    const status = downloadStatus(state.download.id, pin.origin, d);
    if (action === "reviewOpen" || action === "openFile") {
      if (
        !openableDownload(state.download.id, pin.origin, d, chrome.runtime.id)
      )
        throw Error(
          "Dosya tamamlanmadı veya açma koşulları karşılanmadı. İndirme durumunu denetle.",
        );
      const marker = JSON.stringify([
        pin.binding,
        d.id,
        d.filename,
        d.url,
        d.endTime,
        d.fileSize,
        d.mime,
      ]);
      if (action === "reviewOpen") {
        approvedFile = marker;
        el("openFile").hidden = false;
        return (
          status +
          " · " +
          d.fileSize +
          " bayt · " +
          pin.origin +
          " · Varsayılan uygulamada açmak için onayla."
        );
      }
      if (!prior || prior !== marker)
        throw Error("Dosya değişti. Yeniden incele.");
      if (
        !(await chrome.permissions.contains({
          permissions: ["downloads", "downloads.open"],
        }))
      )
        throw Error("Dosya açma izni kaldırıldı.");
      await validatePin();
      const latest = (await get()).download;
      if (latest?.id !== d.id || latest.binding !== pin.binding)
        throw Error("İndirme kaydı değişti.");
      try {
        await chrome.downloads.open(d.id);
      } catch {
        throw Error("Tarayıcı dosyayı açmadı. İndirilenleri kontrol et.");
      }
      return "Dosyayı açma isteği tarayıcıya iletildi.";
    }
    if (action === "reveal" && status.startsWith("Tamamlandı · ")) {
      const latest = (await get()).download;
      if (latest?.id !== state.download.id || latest.binding !== pin.binding)
        throw Error("İndirme kaydı değişti.");
      await chrome.downloads.show(latest.id);
    }
    return status;
  }
  if (action === "export" || action === "reportSend") {
    if (!state.fields && !state.table && !state.meeting)
      throw Error("Önce sayfayı inceleyin.");
    const packet = {
      origin: pin.origin,
      table: state.table,
      fields: state.fields,
      meeting: state.meeting,
    };
    if (action === "reportSend") {
      const code = val("reportCode");
      if (!/^[a-f0-9]{32}$/.test(code))
        throw Error("Talon’daki yeni kodu gir.");
      const request = async (action, body) => {
        const response = await fetch(
          "http://127.0.0.1:48764/talon/v1/" + action,
          {
            method: "POST",
            body,
            credentials: "omit",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(9000),
          },
        );
        if (
          !response.ok ||
          !response.headers.has("Content-Length") ||
          Number(response.headers.get("Content-Length")) > 64
        )
          throw Error("Bağlantı doğrulanamadı.");
        return response.text();
      };
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(code),
      );
      const hash = Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      if ((await request("check")) !== hash) throw Error("Kodlar eşleşmedi.");
      if (
        !confirm(
          pin.origin +
            " · Talon’a yerel olarak gönderilsin mi? Alan sayısı " +
            (packet.fields?.length || 0) +
            ", satır sayısı " +
            (packet.table?.rows.length || 0) +
            ", görüşme bilgisi " +
            (packet.meeting ? "var" : "yok"),
        )
      )
        throw Error("İptal edildi.");
      await validatePin();
      if ((await request("check")) !== hash) throw Error("Kodun süresi doldu.");
      el("reportCode").value = "";
      if ((await request("report", JSON.stringify({ code, packet }))) !== "ok")
        throw Error("Teslim doğrulanamadı.");
      return "Rapor iletildi. Talon’da Raporu al düğmesini kullan.";
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(packet)], { type: "application/json" }),
    );
    a.download = "talon-sekme.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return "Yerel rapor hazır.";
  }
  const link = state.voiceLink;
  const approved = offer;
  if (voice) {
    el("voiceClaim").hidden = true;
    offer = undefined;
    if (
      !approved ||
      approved.until < Date.now() ||
      approved.token !== link?.token
    )
      throw Error("Komut süresi doldu.");
    await verifyLink(pin, link);
  }
  const params = {
    origin: pin.origin,
    link: voice ? link.label : val("link"),
    date: val("date"),
    field: val("field"),
    panel: val("panel"),
    frameTitle: ["scan", "focus", "apply"].includes(action)
      ? val("frameTitle")
      : "",
  };
  if (
    action === "apply" &&
    !confirm(
      params.field +
        " · " +
        params.date +
        " tarihi uygulansın mı? Sayfa seçimi anında işleyebilir.",
    )
  )
    return "İptal edildi.";
  if (action === "pages") {
    if (
      !confirm(
        "İlk tablonun Sonraki sayfa düğmesine en fazla 9 kez basılacak ve satırlar birleştirilecek. Devam edilsin mi?",
      )
    )
      return "İptal edildi.";
    const inspect = async (operation) => {
      await validatePin();
      const active = await current();
      const saved = await get();
      if (
        active.id !== pin.id ||
        new URL(active.url).origin !== pin.origin ||
        saved.pin?.id !== pin.id ||
        saved.pin.profile !== profile
      )
        throw Error("Sekme izni değişti.");
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: pin.id, frameIds: [0] },
        func: inspectPage,
        args: [{ action: operation, params }],
      });
      if (!result || result.error)
        throw Error(result?.error || "Tablo alınamadı.");
      return result;
    };
    let table = state.table,
      count = 0;
    const seen = new Set();
    const column = Number(val("column"));
    for (let i = 0; i < 10; i++) {
      const page = await inspect("table");
      const merged = combine(table, page.rows, page.heading, column);
      const key = JSON.stringify(
        page.rows.slice(page.heading).map((row) => row[column - 1]),
      );
      if (seen.has(key))
        throw Error("Aynı tablo sayfası tekrarlandı. Önceki satırlar korundu.");
      seen.add(key);
      await validatePin();
      if (
        (await current()).id !== pin.id ||
        (await get()).pin?.origin !== pin.origin
      )
        throw Error("Sekme değişti.");
      table = merged;
      await storage.set({ table });
      count++;
      if (i === 9 || (await inspect("advance")).end) break;
    }
    return count + " sayfa · " + table.rows.length + " benzersiz satır.";
  }
  const [{ result: r, documentId }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [0] },
    func: inspectPage,
    args: [{ action, params }],
  });
  if (!r || r.error) throw Error(r?.error || "Sayfa değişti.");
  await validatePin();
  if (action === "download") {
    const target = new URL(r.url);
    if (arm) {
      if (
        !documentId ||
        target.protocol !== "https:" ||
        target.origin !== pin.origin ||
        target.username ||
        target.password ||
        target.href.length > 4096 ||
        !params.link ||
        params.link.length > 120
      )
        throw Error("Aynı kaynaktaki HTTPS bağlantısını seç.");
      await storage.set({
        voiceLink: {
          binding: pin.binding,
          documentId,
          url: target.href,
          label: params.link,
          until: Date.now() + 900000,
          token: crypto.randomUUID().replaceAll("-", ""),
        },
      });
      return "15 dakika bağlı. Önce indir, sonra aç, ama paylaşma komutunu söyle. Onay için bu menüyü aç.";
    }
    if (voice && (documentId !== link.documentId || target.href !== link.url))
      throw Error("Sesli hedef değişti.");
    if (
      target.origin !== pin.origin ||
      target.username ||
      target.password ||
      !confirm(target.origin + target.pathname + " indirilsin mi?")
    )
      throw Error("Yalnız onaylı ve aynı kaynaktaki dosyalar indirilir.");
    await validatePin();
    if (voice) {
      if ((await get()).voiceLink?.token !== link.token)
        throw Error("Sesli hedef değişti.");
      const code = await signal("claim", link.token).catch(() => null);
      if (code !== approved.code)
        throw Error("Komut iptal edildi veya süresi doldu.");
      await verifyLink(pin, link);
      await validatePin();
      await storage.remove("voiceLink");
    }
    const result = await chrome.runtime.sendMessage({
      documentId,
      kind: "download",
      binding: pin.binding,
      url: target.href,
    });
    if (result.error) throw Error(result.error);
    if (transfer) {
      el("output").textContent =
        "İndirme " +
        result.id +
        " tamamlanınca inceleme açılacak. Paylaşım kapalı.";
      for (let attempt = 0; attempt < 60; attempt++) {
        await validatePin();
        const [file] = await chrome.downloads.search({ id: result.id });
        if (!file || file.state === "interrupted")
          throw Error("İndirme kesildi. Dosya açılmadı.");
        if (file.state === "complete")
          return run("reviewOpen", { id: result.id, binding: pin.binding });
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return "İndirme devam ediyor. Tamamlandığında açmadan önce incele.";
    }
    return "İndirme numarası " + result.id;
  }
  if (r.rows) {
    const table = combine(
      state.table,
      r.rows,
      r.heading,
      Number(val("column")),
    );
    await storage.set({ table });
    return table.rows.length + " benzersiz satır.";
  }
  if (r.fields) {
    await storage.set({ fields: r.fields });
    return (
      (r.limited
        ? "Form tarama sınırına ulaşıldı. Bazı alanlar eksik olabilir.\n"
        : "") +
      r.fields
        .map((f) =>
          [f.label, f.required ? "zorunlu" : "isteğe bağlı", f.format, f.error]
            .filter(Boolean)
            .join(" · "),
        )
        .join("\n") +
      "\nDışarıda bırakılan çerçeve: " +
      r.excludedFrames
    );
  }
  if (r.date) return "Doğrulandı · " + r.date;
  const owner = (await get()).pin;
  if (
    owner?.id !== pin.id ||
    owner.binding !== pin.binding ||
    owner.origin !== pin.origin ||
    owner.profile !== profile
  )
    throw Error("Sekme bağı değişti.");
  await storage.set({ meeting: r });
  return (
    "Görüşme mikrofonu · " +
    r.mic +
    "\n" +
    [...r.devices, ...r.selected, ...r.media, ...r.controls].join("\n")
  );
}
for (const button of document.querySelectorAll("button"))
  button.onclick = async (event) => {
    if (
      [
        "reportSend",
        "arm",
        "voiceClaim",
        "transfer",
        "reviewOpen",
        "openFile",
      ].includes(button.id) &&
      !event.isTrusted
    )
      return;
    el("monitor").checked = false;
    const buttons = document.querySelectorAll("button");
    buttons.forEach((b) => (b.disabled = true));
    el("output").textContent = "Bekleniyor…";
    try {
      el("output").textContent = await run(button.id);
    } catch (e) {
      el("output").textContent = e.message.slice(0, 230);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };

let monitoring = false;
async function refreshMeeting() {
  const toggle = el("monitor");
  if (!toggle.checked || monitoring || document.hidden) return;
  monitoring = true;
  try {
    const message = await run("meeting");
    if (toggle.checked) el("output").textContent = message;
  } catch {
    if (toggle.checked)
      el("output").textContent =
        "Görüşme izleme durdu. Seçili sekmeyi ve izinleri kontrol et.";
    toggle.checked = false;
  } finally {
    monitoring = false;
  }
}
el("monitor").onchange = refreshMeeting;
setInterval(refreshMeeting, 2000);
