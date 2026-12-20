// İki çağrı da aynı uzantının yalıtılmış dünyasında ve aynı belgede çalışır.
export async function approvedTarget({ origin, kind, label, token, value }) {
  const fail = (error) => ({ error });
  const slot = Symbol.for("talon.approved-target");
  const pending = globalThis[slot];
  delete globalThis[slot];
  if (
    window.top !== window ||
    location.origin !== origin ||
    !/^https?:$/.test(location.protocol) ||
    document.visibilityState !== "visible"
  )
    return fail("Görünür üst belge değişti.");
  const normalize = (s) =>
    s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  if (
    !["fill", "press", "follow"].includes(kind) ||
    typeof label !== "string" ||
    !normalize(label) ||
    label.length > 120
  )
    return fail("Tam etiketi yazın.");
  const name = (n) => {
    const ids = (n.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .slice(0, 10);
    return normalize(
      ids
        .map((id) => document.getElementById(id)?.textContent || "")
        .join(" ")
        .trim() ||
        n.getAttribute("aria-label") ||
        n.labels?.[0]?.innerText ||
        n.innerText ||
        n.placeholder ||
        "",
    );
  };
  const selector =
    kind === "fill"
      ? "input, textarea"
      : kind === "press"
        ? "button"
        : "a[href]";
  const candidates = document.querySelectorAll(selector);
  if (candidates.length > 1500) return fail("Sayfada çok fazla aday var.");
  const groupName = (n) => {
    const group = n.closest("fieldset,[role=group]");
    const legend = group?.querySelector(":scope > legend");
    if (legend) return normalize(legend.innerText);
    if (!group) return "";
    return normalize(
      group.getAttribute("aria-label") ||
        (group.getAttribute("aria-labelledby") || "")
          .split(/\s+/)
          .slice(0, 10)
          .map((id) => document.getElementById(id)?.textContent || "")
          .join(" "),
    );
  };
  const matches = Array.from(candidates).filter(
    (n) =>
      n.getClientRects().length &&
      getComputedStyle(n).visibility === "visible" &&
      (name(n) === normalize(label) ||
        (kind === "fill" &&
          name(n) &&
          groupName(n) &&
          groupName(n) + " > " + name(n) === normalize(label))),
  );
  if (matches.length !== 1) return fail("Görünür tek bir eşleşme gerekli.");
  const node = matches[0],
    rect = node.getBoundingClientRect();
  if (
    node.closest(
      "[hidden],[inert],[aria-disabled=true],[aria-hidden=true],[contenteditable]",
    ) ||
    node.matches(":disabled") ||
    !node.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }) ||
    !node.contains(
      document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      ),
    )
  )
    return fail("Örtülü veya erişilemeyen hedef. Önce görünür alana getirin.");
  const meta = [
    name(node),
    groupName(node),
    node.id,
    node.name,
    node.type,
    node.getAttribute("autocomplete"),
    node.getAttribute("title"),
    node.getAttribute("aria-label"),
    node.placeholder,
    node.labels?.[0]?.innerText,
    node.innerText,
    node.getAttribute("href"),
    node.getAttribute("data-action"),
    node.form?.action,
  ].join(" ");
  const clean = meta
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .replaceAll("ı", "i");
  if (
    /password|passwd|parola|sifre|one-time|otp|2fa|secret|token|pin\b|guvenlik|verification|dogrulama|iban|kart|card|cc-|cvv|cvc|credit|payment|checkout|odeme|kimlik|kullanici|username|e-mail|email|tel\b|phone|telefon|api.?key|login|sign.?in|giris|delete|remove|erase|sil\b|kaldir|gonder|submit|send|purchase|satin|logout|log.?out|confirm|onay|buy|cancel|iptal|save|kaydet|paylas|publish|yayinla|reset|unsubscribe/.test(
      clean,
    )
  )
    return fail("Hassas veya değişiklik yapan hedef desteklenmiyor.");
  const href = location.href;
  let target = "";
  if (kind === "fill") {
    if (
      !["text", "search", "textarea"].includes(node.type) ||
      node.readOnly ||
      node.value ||
      node.form?.querySelector(
        'input[type=password],input[autocomplete="one-time-code"]',
      )
    )
      return fail(
        "Yalnız boş ve düzenlenebilir normal metin alanları desteklenir.",
      );
  } else if (kind === "press") {
    if (
      node.type !== "button" ||
      node.form ||
      node.closest("form") ||
      !/^(?:daha fazla göster|daha az göster|ayrıntılar|detaylar|önizleme|filtreler|arama|ara|sonraki sayfa|önceki sayfa|show more|show less|details|preview|filters|search|next page|previous page)$/u.test(
        name(node),
      )
    )
      return fail("Yalnız form dışı görüntüleme düğmeleri desteklenir.");
  } else {
    const url = new URL(node.href);
    if (
      url.href === href ||
      !["http:", "https:"].includes(url.protocol) ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      url.search ||
      node.hasAttribute("download") ||
      node.hasAttribute("ping") ||
      !["", "_self"].includes(node.target) ||
      !/^\/[a-z0-9/_.-]*$/i.test(url.pathname) ||
      url.pathname.length > 240 ||
      !/^#?[a-z0-9_-]*$/i.test(url.hash)
    )
      return fail("Yalnız aynı sitede basit, parametresiz bir bağlantı seçin.");
    target = url.href;
  }
  if (!token) {
    const key = crypto.randomUUID();
    globalThis[slot] = {
      key,
      node,
      href,
      kind,
      meta,
      target,
      expires: Date.now() + 30000,
    };
    return { token: key, target };
  }
  if (
    !pending ||
    pending.key !== token ||
    pending.node !== node ||
    pending.kind !== kind ||
    pending.meta !== meta ||
    pending.target !== target ||
    pending.href !== href ||
    pending.expires < Date.now()
  )
    return fail("Hedef değişti. Tekrar inceleyin.");
  if (kind === "fill") {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 500 ||
      /[\u0000-\u001f]/.test(value) ||
      (node.maxLength >= 0 && value.length > node.maxLength)
    )
      return fail("Metin uzunluğu veya biçimi uygun değil.");
    const proto =
      node instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 220));
    if (
      !node.isConnected ||
      node.value !== value ||
      location.href !== href ||
      !node.validity.valid
    )
      return fail("Yazma doğrulanamadı. Alanı elle kontrol edin.");
    return { done: "Alan değeri doğrulandı. Form gönderilmedi." };
  }
  if (kind === "follow") {
    location.assign(target);
    return { destination: target };
  }
  const state = () =>
    JSON.stringify([
      node.getAttribute("aria-expanded"),
      node.getAttribute("aria-pressed"),
      node.getAttribute("aria-selected"),
      name(node),
    ]);
  const before = state();
  node.click();
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (location.href !== href || !node.isConnected) break;
    if (before !== state()) return { done: "Düğme durumu değişti." };
  }
  return fail("İstek iletildi, sonuç doğrulanamadı. Elle kontrol edin.");
}
