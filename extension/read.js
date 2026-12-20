export async function inspectPage({ action, params }) {
  let document = window.document;
  if (params.frameTitle) {
    const matches = Array.from(
      document.querySelectorAll("iframe[title]"),
    ).filter(
      (f) =>
        f.title.trim() === params.frameTitle &&
        f.getClientRects().length &&
        getComputedStyle(f).visibility === "visible",
    );
    const frame = matches[0];
    const nested = frame?.contentDocument;
    if (
      matches.length !== 1 ||
      !nested ||
      nested.location.origin !== params.origin ||
      !["scan", "focus", "apply"].includes(action)
    )
      return {
        error:
          "Aynı kökende tek bir görünür çerçeve seçin. Başka köken için ayrıca sekme izni gerekir.",
      };
    document = nested;
  }
  const text = (node) =>
    (node?.innerText || node?.textContent || "").trim().slice(0, 400);
  const visible = (node) =>
    node.getClientRects().length &&
    getComputedStyle(node).visibility !== "hidden";
  const list = (selector) =>
    Array.from(document.querySelectorAll(selector))
      .slice(0, 1000)
      .filter(visible);
  const related = (ids) =>
    (ids || "")
      .split(/\s+/)
      .slice(0, 12)
      .map((id) => text(document.getElementById(id)))
      .filter(Boolean)
      .join(" ")
      .slice(0, 400);
  const label = (node) =>
    related(node.getAttribute("aria-labelledby")) ||
    text(node.labels?.[0]) ||
    node.getAttribute("aria-label") ||
    node.placeholder ||
    node.name ||
    "Etiketsiz alan";
  if (window.top !== window || location.origin !== params.origin)
    return { error: "Adres değişti." };
  if (params.panel) {
    const ready = () =>
      list(
        "h1,h2,h3,h4,h5,h6,[role=heading],[role=tab][aria-selected=true]",
      ).some((h) => {
        if (text(h) !== params.panel || h.closest("[aria-busy=true]"))
          return false;
        const id = h.getAttribute("aria-controls");
        if (!id) {
          const region =
            h.closest("[role=tabpanel],section,[role=region],main") ||
            h.parentElement;
          return (
            !!region &&
            !region.querySelector(
              "[aria-busy=true],[role=progressbar]:not([aria-valuenow])",
            )
          );
        }
        const panel = document.getElementById(id);
        return (
          panel &&
          visible(panel) &&
          !panel.closest("[aria-busy=true],[aria-hidden=true]") &&
          !panel.querySelector("[aria-busy=true]") &&
          !!(text(panel) || panel.querySelector("input,select,textarea,table"))
        );
      });
    if (!ready()) {
      const ok = await new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          if (ready()) finish(true);
        });
        const timer = setTimeout(() => finish(false), 8000);
        function finish(v) {
          clearInterval(poll);
          observer.disconnect();
          clearTimeout(timer);
          resolve(v);
        }
        const poll = setInterval(() => {
          if (ready()) finish(true);
        }, 120);
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true,
        });
      });
      if (!ok) return { error: "Panel 8 saniye içinde hazır olmadı." };
    }
  }
  if (!document.defaultView || document.defaultView.document !== document)
    return { error: "Çerçeve değişti." };
  if (action === "meeting") {
    const targets = list("button,[role=button]").map(
      (b) => b.getAttribute("aria-label") || b.title || text(b),
    );
    const states = new Set(
      targets
        .map((s) => s.trim().toLocaleLowerCase("tr-TR").replaceAll("ı", "i"))
        .flatMap((s) => {
          if (
            /^(unmute|turn on microphone|mikrofonu aç|sesi aç|microphone off|microphone is off)(?:$|[ (·,])/.test(
              s,
            )
          )
            return ["Sessiz"];
          if (
            /^(mute|turn off microphone|mikrofonu kapat|sessize al|microphone on|microphone is on)(?:$|[ (·,])/.test(
              s,
            )
          )
            return ["Açık"];
          return [];
        }),
    );
    const access = async (name) => {
      try {
        const { state } = await navigator.permissions.query({ name });
        return state === "granted"
          ? "İzinli"
          : state === "denied"
            ? "Engelli"
            : "İzin gerekiyor";
      } catch {
        return "Belirsiz";
      }
    };
    const playback = list("video,audio").some(
      (node) =>
        !node.paused && !node.muted && node.volume > 0 && node.readyState >= 2,
    );
    const media = list("audio,video").slice(0, 30);
    const status = (kind) => {
      const tracks = media.flatMap((m) =>
        m.srcObject instanceof MediaStream
          ? m.srcObject.getTracks().filter((t) => t.kind === kind)
          : [],
      );
      return !tracks.length
        ? "iz bulunamadı"
        : tracks.some((t) => t.readyState === "live" && t.enabled && !t.muted)
          ? "etkin iz var"
          : "duraklatılmış veya kapalı";
    };
    const selected = list("select,[role=combobox]")
      .filter((node) =>
        /mikrofon|microphone|kamera|camera|speaker|hoparlör|audio input|audio output/i.test(
          label(node),
        ),
      )
      .map((node) => {
        const option = node.selectedOptions?.[0];
        return [
          label(node),
          text(option) ||
            node.getAttribute("aria-valuetext") ||
            "seçim bildirilmedi",
        ]
          .join(" · ")
          .slice(0, 400);
      })
      .slice(0, 3);
    return {
      capturedAt: Date.now(),
      selected,
      media: [
        "Ses · " + status("audio"),
        "Görüntü · " + status("video"),
        media.some((m) => m.sinkId)
          ? "Medya için özel ses çıkışı atanmış"
          : "Özel çıkış saptanmadı",
      ],
      mic: states.size === 1 ? [...states][0] : "Belirsiz",
      devices: [
        "Mikrofon · " + (await access("microphone")),
        "Kamera · " + (await access("camera")),
        playback ? "Sesi açık medya oynuyor" : "Sesi açık medya saptanmadı",
      ],
      controls: targets
        .filter((s) => /camera|kamera|speaker|hoparlör/i.test(s))
        .slice(0, 6),
    };
  }
  if (action === "download") {
    if (
      !params.link?.trim() ||
      document.querySelectorAll("a[href]").length > 1000
    )
      return { error: "Bağlantı adı boş veya sayfada çok fazla bağlantı var." };
    const links = list("a[href]").filter(
      (a) =>
        (text(a) || a.getAttribute("aria-label")) === params.link &&
        !a.closest("[aria-disabled=true],[inert]"),
    );
    if (links.length !== 1) return { error: "Tek bir bağlantı seçin." };
    return { url: links[0].href };
  }
  if (action === "advance") {
    const current = () => list("table")[0];
    const table = current();
    if (
      !table ||
      (!document.hasFocus() && document.visibilityState !== "visible")
    )
      return { error: "Sekme veya tablo görünür değil." };
    const region = table.parentElement;
    const choices = list("button[type=button]").filter(
      (btn) =>
        region.contains(btn) &&
        !btn.form &&
        !btn.closest("tr") &&
        /^(sonraki sayfa|next page)$/i.test(
          btn.getAttribute("aria-label") || text(btn),
        ),
    );
    if (choices.length !== 1)
      return { error: "Tek bir Sonraki sayfa düğmesi bulunamadı." };
    const button = choices[0];
    if (button.disabled || button.getAttribute("aria-disabled") === "true")
      return { end: true };
    const before = table.innerText;
    button.click();
    let last = "";
    for (let i = 0; i < 32; i++) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      if (
        document.visibilityState !== "visible" ||
        location.origin !== params.origin
      )
        break;
      const next = current();
      const value =
        next && !next.closest('[aria-busy="true"]') && next.rows.length > 1
          ? next.innerText
          : "";
      if (value && value !== before && value === last)
        return { advanced: true };
      last = value;
    }
    return { error: "Tablo değişimi doğrulanamadı. Düğmeye tekrar basılmadı." };
  }
  if (action === "table") {
    const table = list("table")[0];
    if (!table) return { error: "Görünür tablo yok." };
    if (
      table.closest("[aria-busy=true]") ||
      table.querySelector("[aria-busy=true]")
    )
      return { error: "Tablo henüz hazır değil." };
    if (table.rows.length > 500)
      return { error: "Tabloda 500 satır sınırı aşıldı." };
    const rows = Array.from(table.rows).filter(
      (r) => visible(r) && r.parentElement !== table.tFoot,
    );
    if (rows.length > 500 || rows.some((r) => r.cells.length > 50))
      return { error: "En fazla 500 satır ve 50 sütun." };
    const header = table.tHead
      ? rows.filter((r) => r.parentElement === table.tHead).length
      : Number(
          !!rows[0]?.cells.length &&
            Array.from(rows[0].cells).every(
              (c) => c.tagName === "TH" && c.scope !== "row",
            ),
        );
    const cells = rows.map((r) => Array.from(r.cells).filter(visible));
    let size = 0;
    const values = rows.map(() => []);
    for (const [i, row] of cells.entries()) {
      let j = 0;
      for (const cell of row) {
        while (values[i][j] !== undefined) j++;
        const height =
          cell.rowSpan ||
          rows
            .slice(i)
            .findIndex((r) => r.parentElement !== rows[i].parentElement);
        const stop = height < 0 ? rows.length : i + height;
        if (
          stop > rows.length ||
          rows[stop - 1].parentElement !== rows[i].parentElement ||
          j + cell.colSpan > 50 ||
          cell.querySelector("table")
        )
          return { error: "Birleşik hücre sınırı veya iç içe tablo." };
        const value = cell.innerText.trim();
        if (value.length > 4000) return { error: "Hücre sınırı aşıldı." };
        for (let y = i; y < stop; y++)
          for (let x = j; x < j + cell.colSpan; x++) {
            if (values[y][x] !== undefined)
              return { error: "Hücreler çakışıyor." };
            values[y][x] = value;
          }
      }
      const data = values[i];
      if (Array.from(data).some((x) => x === undefined))
        return { error: "Eksik sütun." };
      if (
        data.some((v) => v.length > 4000) ||
        (size += JSON.stringify(data).length) > 900000
      )
        return {
          error: "Satırları kesmeden aktarmak için daha küçük bir tablo seçin.",
        };
    }
    return { rows: values, heading: header };
  }
  const fields = list("input,textarea,select")
    .filter(
      (n) =>
        !n.matches(":disabled") &&
        n.type !== "hidden" &&
        !["submit", "button", "reset", "image"].includes(n.type),
    )
    .slice(0, 120);
  if (action === "apply") {
    if (
      !params.field?.trim() ||
      document.querySelectorAll("input,textarea,select").length > 1000 ||
      fields.length >= 120
    )
      return {
        error: "Tarih alanını açıkça seçin veya daha küçük bir form kullanın.",
      };
    const matches = fields.filter(
      (n) => n.type === "date" && !n.readOnly && label(n) === params.field,
    );
    const groups = list("fieldset").filter(
      (node) => text(node.querySelector(":scope > legend")) === params.field,
    );
    if (!matches.length && !groups.length) {
      const grids = list('[role="grid"]').filter(
        (g) => label(g) === params.field,
      );
      const sample = document.createElement("input");
      sample.type = "date";
      sample.value = params.date;
      if (grids.length !== 1 || !sample.value || sample.value !== params.date)
        return { error: "Takvim veya tarih doğrulanamadı." };
      const candidates = () =>
        Array.from(grids[0].querySelectorAll("button[type=button]")).filter(
          (b) =>
            visible(b) &&
            !b.disabled &&
            !b.closest("[aria-disabled=true],[aria-hidden=true]") &&
            (b.dataset.date === params.date ||
              b.getAttribute("aria-label") === params.date),
        );
      // Yalnızca adı ve ay bilgisi doğrulanabilen takvimde ilerle.
      const monthNumber=(raw)=>{
        const match=/^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(raw);
        return match ? Number(match[1])*12+Number(match[2])-1 : null;
      };
      const monthOf=(grid)=>{
        const explicit=monthNumber(grid.dataset.month);
        if(explicit!==null)return explicit;
        const counts=new Map();
        for(const node of Array.from(grid.querySelectorAll("button[data-date],button[aria-label]")).slice(0,64)){
          if(!visible(node))continue;
          const key=monthNumber(node.dataset.date??node.getAttribute("aria-label"));
          if(key!==null) counts.set(key,(counts.get(key)??0)+1);
        }
        const ordered=[...counts].sort((a,b)=>b[1]-a[1]);
        return ordered.length && (ordered.length===1||ordered[0][1]>ordered[1][1])?ordered[0][0]:null;
      };
      const desired=monthNumber(params.date);
      if(desired===null)return {error:"Geçersiz tarih."};
      for(let turn=0;turn<24&&!candidates().length;turn++){
        const grid=grids[0], current=monthOf(grid);
        if(current===null||current===desired||Math.abs(current-desired)>24) break;
        const direction=Math.sign(desired-current);
        const allowed=direction===1? /^(sonraki ay|gelecek ay|next month)$/u:/^(önceki ay|geçen ay|previous month)$/u;
        const container=grid.closest('[role=dialog], [data-calendar]')??grid;
        const nav=Array.from(container.querySelectorAll("button[type=button]")).filter(b=>visible(b)&& !b.form && !b.disabled && !b.closest('[aria-disabled=true], [aria-hidden=true]') && allowed.test((b.getAttribute('aria-label')||text(b)).trim().toLocaleLowerCase("tr-TR")));
        if(nav.length!==1||!grid.isConnected||container.querySelectorAll('[role=grid]').length>1)break;
        nav[0].click();
        let advanced=false;
        for(let t=0;t<20;t++){
          await new Promise(done=>setTimeout(done,50));
          const active=list('[role="grid"]').filter(g=>label(g)===params.field);
          if(active.length!==1)continue;
          const seen=monthOf(active[0]);
          if(seen===current+direction){grids[0]=active[0];advanced=true;break;}
          if(seen!==null&&seen!==current)break;
        }
        if(!advanced)return {error:"Ay değişimi doğrulanamadı. Elle kontrol edin."};
      }
      const days = candidates();
      if (days.length !== 1 || days[0].closest("form"))
        return { error: "Tek bir uygun takvim günü seçin." };
      const selected = () => {
        const items = candidates();
        return (
          grids[0].isConnected &&
          items.length === 1 &&
          !!items[0].closest("[aria-selected=true],[aria-pressed=true]")
        );
      };
      if (!selected()) days[0].click();
      for (let t = 0; t < 20; t++) {
        if (selected()) return { date: params.date };
        await new Promise((done) => setTimeout(done, 100));
      }
      return { error: "Gün seçimi doğrulanamadı. Elle kontrol edin." };
    }
    if (!matches.length && groups.length === 1 && params.field && params.date) {
      const sample = document.createElement("input");
      sample.type = "date";
      sample.value = params.date;
      if (!sample.value) return { error: "Geçersiz tarih." };
      const parts = params.date.split("-").map(Number);
      const selectors = [/^(yıl|year)$/i, /^(ay|month)$/i, /^(gün|day)$/i];
      const monthNames = ["tr-TR", "en-US"].flatMap((locale) =>
        ["long", "short"].map((month) =>
          new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" })
            .format(new Date(Date.UTC(2024, parts[1] - 1, 1)))
            .toLocaleLowerCase(locale),
        ),
      );

      const controls = selectors.map((rx, i) => {
        const found = fields.filter(
          (n) =>
            n.tagName === "SELECT" &&
            !n.multiple &&
            n.closest("fieldset") === groups[0] &&
            rx.test(label(n)),
        );
        if (found.length !== 1) return null;
        const node = found[0];
        const named =
          i === 1
            ? Array.from(node.options).filter(
                (o) =>
                  !o.matches(":disabled") &&
                  ["tr-TR", "en-US"].some((locale) =>
                    monthNames.includes(
                      o.label.trim().toLocaleLowerCase(locale),
                    ),
                  ),
              )
            : [];
        if (named.length)
          return named.length === 1 &&
            named[0].value &&
            Array.from(node.options).filter((o) => o.value === named[0].value)
              .length === 1
            ? { node, value: named[0].value }
            : null;
        const choices = Array.from(node.options).filter(
          (o) =>
            !o.matches(":disabled") &&
            /^\d+$/.test(o.value) &&
            Number(o.value) === parts[i],
        );
        if (
          choices.length !== 1 ||
          (i === 1 &&
            Array.from(node.options).some(
              (o) => o.value === "0" && !o.disabled,
            ))
        )
          return null;
        return { node, value: choices[0].value };
      });
      if (controls.some((c) => !c))
        return { error: "Yıl, ay ve gün alanları açıkça eşleşmedi." };
      for (const { node, value } of controls) node.value = value;
      for (const { node } of controls) {
        if (!node.isConnected) break;
        for (const event of ["input", "change"])
          node.dispatchEvent(new Event(event, { bubbles: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
      return controls.every(
        ({ node, value }) =>
          node.isConnected && node.value === value && node.validity.valid,
      )
        ? { date: params.date }
        : { error: "Sayfadaki tarihi elle doğrulayın." };
    }
    if (matches.length !== 1 || groups.length || !params.date)
      return { error: "Tek ve düzenlenebilir tarih alanı seçin." };
    const node = matches[0],
      sample = node.cloneNode(false);
    sample.value = params.date;
    if (!sample.validity.valid || sample.value !== params.date)
      return { error: "Tarih aralık dışında." };
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(node, params.date);
    for (const event of ["input", "change"])
      node.dispatchEvent(new Event(event, { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    return node.isConnected && node.value === params.date && node.validity.valid
      ? { date: node.value }
      : { error: "Sayfa tarihi doğrulamadı." };
  }
  let first;
  const report = fields.map((n) => {
    const required = n.required || n.getAttribute("aria-required") === "true";
    const missing =
      n.validity.valueMissing ||
      (required &&
        (n.type === "checkbox"
          ? !n.checked
          : n.type === "radio"
            ? !fields.some(
                (v) =>
                  v.type === "radio" &&
                  v.name === n.name &&
                  v.form === n.form &&
                  v.checked,
              )
            : !n.value.trim()));
    const error =
      missing ||
      !n.validity.valid ||
      ["true", "grammar", "spelling"].includes(n.getAttribute("aria-invalid"));
    if (error && !first) first = n;
    const desc =
      n.getAttribute("aria-errormessage") || n.getAttribute("aria-describedby");
    return {
      label: label(n).slice(0, 120),
      required,
      format: [
        n.type,
        n.pattern && "desen " + n.pattern,
        n.min && "en az " + n.min,
        n.max && "en çok " + n.max,
        n.step && "adım " + n.step,
        n.minLength > 0 && "en az " + n.minLength + " karakter",
        n.maxLength > 0 && "en fazla " + n.maxLength + " karakter",
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 160),
      error: error ? related(desc) || (missing ? "Eksik" : "Geçersiz") : "",
    };
  });
  if (action === "focus" && first) {
    first.scrollIntoView({ block: "center" });
    first.focus();
  }
  return {
    fields: report,
    limited:
      fields.length >= 120 ||
      document.querySelectorAll("input,textarea,select").length > 1000,
    excludedFrames: document.querySelectorAll("iframe,frame").length,
  };
}
export function combine(saved, rows, heading, column) {
  const titles = rows.slice(0, heading),
    body = rows.slice(heading);
  if (
    !Number.isInteger(column) ||
    column < 1 ||
    column > 50 ||
    !body.length ||
    body.some((row) => !row[column - 1])
  )
    throw Error("Kimlik sütununu denetleyin.");
  const meta = { titles, column, width: body[0].length };
  if (saved && JSON.stringify(saved.meta) !== JSON.stringify(meta))
    throw Error("Tablo biçimi değişti. Yeniden seçim yapın.");
  const map = new Map();
  for (const row of [...(saved?.rows || []), ...body]) {
    const key = row[column - 1];
    if (
      row.length !== meta.width ||
      (map.has(key) && JSON.stringify(map.get(key)) !== JSON.stringify(row))
    )
      throw Error("Aynı kimlikte farklı satır veya sütun uyuşmazlığı.");
    map.set(key, row);
  }
  const result = { meta, rows: Array.from(map.values()) };
  if (map.size > 3000 || JSON.stringify(result).length > 900000)
    throw Error("Tablo boyut sınırına ulaştı.");
  return result;
}

export function downloadStatus(id, origin, item) {
  if (!item || item.id !== id || item.incognito) return "Kayıt yok.";
  const valid = [item.url, item.finalUrl || item.url].every((url) => {
    try {
      const u = new URL(url);
      return (
        /^https?:$/.test(u.protocol) &&
        !u.username &&
        !u.password &&
        u.origin === origin
      );
    } catch {
      return false;
    }
  });
  if (!valid) return "İndirme adresi değişti. Dosyayı tarayıcıda kontrol edin.";
  if (item.state === "interrupted")
    return "İndirme kesildi. Dosya hazır değil.";
  if (item.state === "in_progress") {
    if (item.paused) return "İndirme duraklatıldı.";
    const ratio =
      item.totalBytes > 0
        ? " · %" +
          Math.max(
            0,
            Math.min(
              99,
              Math.floor((100 * item.bytesReceived) / item.totalBytes),
            ),
          )
        : "";
    return "İndiriliyor" + ratio;
  }
  if (
    item.state !== "complete" ||
    (item.totalBytes > 0 && item.bytesReceived !== item.totalBytes) ||
    (item.fileSize >= 0 &&
      item.totalBytes > 0 &&
      item.fileSize !== item.totalBytes) ||
    !item.exists ||
    item.danger !== "safe" ||
    !item.filename ||
    /\.(crdownload|part|tmp|download|partial)$/i.test(item.filename)
  )
    return "Dosya kullanılamıyor. Tarayıcıda kontrol edin.";
  return "Tamamlandı · " + item.filename.split(/[\\/]/).pop();
}

export function openableDownload(id, origin, item, extensionId) {
  if (
    !Number.isSafeInteger(id) ||
    id < 0 ||
    !extensionId ||
    !origin.startsWith("https://") ||
    !downloadStatus(id, origin, item).startsWith("Tamamlandı · ") ||
    item.byExtensionId !== extensionId ||
    item.finalUrl !== item.url ||
    item.paused ||
    !Number.isSafeInteger(item.fileSize) ||
    item.fileSize < 1 ||
    item.fileSize > 25000000 ||
    item.fileSize !== item.bytesReceived ||
    item.fileSize !== item.totalBytes
  )
    return false;
  const name = item.filename.split(/[\\/]/u).at(-1);
  if (
    !name ||
    name.length > 160 ||
    /[\p{C}:]/u.test(name) ||
    item.filename.startsWith("\\\\") ||
    item.filename.startsWith("//")
  )
    return false;
  const match =
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _()-]*\.(txt|png|jpg|jpeg)$/iu.exec(name);
  if (!match) return false;
  const formats = {
    txt: "text/plain",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
  };
  return formats[match[1].toLowerCase()] === item.mime;
}
