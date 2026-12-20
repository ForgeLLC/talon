// Bağlı sekme kapatılınca izni ve yerel içeriği sil.
async function expire(id) {
  const { pin } = await chrome.storage.session.get("pin");
  if (pin?.id === id)
    await chrome.storage.session.remove([
      "pin",
      "fields",
      "table",
      "meeting",
      "download",
      "voiceLink",
    ]);
}
chrome.tabs.onRemoved.addListener((id) => void expire(id));
chrome.tabs.onReplaced.addListener((added, removed) => void expire(removed));

// Dosya seçicisi açılır pencereyi kapatsa bile indirme kimliğini işçi saklar.
async function startDownload({ url, binding, documentId }) {
  const session = chrome.storage.session;
  const read = async () => {
    const { pin } = await session.get("pin");
    if (!pin || !binding || pin.binding !== binding) throw Error();
    return pin;
  };
  const pin = await read();
  const tab = await chrome.tabs.get(pin.id);
  const target = new URL(url);
  if (
    !tab.active ||
    tab.incognito ||
    new URL(tab.url).origin !== pin.origin ||
    !/^https?:$/.test(target.protocol) ||
    target.username ||
    target.password ||
    target.origin !== pin.origin ||
    target.href.length > 4096 ||
    !(await chrome.permissions.contains({ permissions: ["downloads"] }))
  )
    throw Error();
  if (documentId) {
    const [proof] = await chrome.scripting.executeScript({
      target: { tabId: pin.id, documentIds: [documentId] },
      func: () => document.visibilityState === "visible",
    });
    if (!proof?.result || proof.documentId !== documentId) throw Error();
  }
  await read();
  const id = await chrome.downloads.download({
    url: target.href,
    saveAs: true,
    conflictAction: "uniquify",
  });
  await read();
  await session.set({ download: { id, binding } });
  return { id };
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL("popup.html") ||
    message?.kind !== "download"
  )
    return false;
  startDownload(message).then(reply, () =>
    reply({
      error:
        "İndirme iptal edildi veya izin değişti. İndirilenleri kontrol edin.",
    }),
  );
  return true;
});
