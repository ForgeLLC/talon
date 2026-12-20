import { randomUUID } from "node:crypto";
const options = new Map();
let grant, selected, preview;
export function clearDevice() {
  options.clear();
  grant = preview = selected = undefined;
}
export function allowCamera(wc) {
  const permit = grant;
  grant = undefined;
  return !!permit && permit.wc === wc && performance.now() < permit.until;
}
export function lockedWindow() {
  return selected;
}
function exact(list, target) {
  const matches = list.filter(
    (s) => s.id === target.id && s.name === target.title,
  );
  if (matches.length !== 1) throw Error("screen");
  return matches[0];
}
async function windows(
  desktopCapturer,
  thumbnailSize = { width: 0, height: 0 },
) {
  return desktopCapturer.getSources({ types: ["window"], thumbnailSize });
}
export async function windowSource({
  lockedTarget,
  display,
  desktopCapturer,
  screen,
  signal,
}) {
  signal.throwIfAborted();
  const thumbnailSize = { width: 2560, height: 1600 };
  if (selected !== lockedTarget) throw Error("screen");
  if (lockedTarget) {
    const list = await windows(desktopCapturer, thumbnailSize);
    signal.throwIfAborted();
    if (selected !== lockedTarget) throw Error("screen");
    return exact(list, lockedTarget);
  }
  const list = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize,
  });
  signal.throwIfAborted();
  if (selected) throw Error("screen");
  return (
    list.find((s) => s.display_id === String(display.id)) ??
    (list.length === 1 && screen.getAllDisplays().length === 1 ? list[0] : null)
  );
}
export async function deviceTool(
  req,
  { signal, win, choose, confirm, fail, desktopCapturer },
) {
  signal.throwIfAborted();
  if (req.action === "camera") {
    await confirm(
      choose(
        "Kamerayı yerel olarak kısaca dene? Görüntü kaydedilmez veya paylaşılmaz.",
        "Test the camera briefly on this device? Video is never recorded or shared.",
      ),
    );
    signal.throwIfAborted();
    grant = { wc: win.webContents, until: performance.now() + 5000 };
    return "";
  }
  if (req.action === "status") return selected?.title ?? "";
  if (req.action === "unlock") {
    clearDevice();
    return "";
  }
  if (req.action === "list") {
    await confirm(
      choose("Yerel pencere adlarını listele?", "List local window titles?"),
    );
    const sources = await windows(desktopCapturer);
    signal.throwIfAborted();
    options.clear();
    preview = undefined;
    const rows = [];
    for (const source of sources.slice(0, 120)) {
      if (
        !source.id.startsWith("window:") ||
        !source.name ||
        source.name.length > 240 ||
        source.name === "Talon"
      )
        continue;
      const id = randomUUID();
      options.set(id, {
        id: source.id,
        title: source.name,
        until: performance.now() + 60000,
      });
      rows.push({ id, title: source.name });
    }
    return JSON.stringify(rows);
  }
  const target = options.get(req.id);
  if (!target || performance.now() >= target.until) fail("screen");
  if (req.action === "preview") {
    preview = undefined;
    await confirm(
      choose(
        "Bu pencereyi yerel olarak önizle?",
        "Preview this window locally?",
      ) +
        "\n" +
        target.title,
    );
    signal.throwIfAborted();
    const source = exact(
      await windows(desktopCapturer, { width: 720, height: 450 }),
      target,
    );
    signal.throwIfAborted();
    if (source.thumbnail.isEmpty() || options.get(req.id) !== target)
      fail("screen");
    preview = target;
    return source.thumbnail.toJPEG(75).toString("base64");
  }
  if (req.action !== "lock" || preview !== target) fail("screen");
  exact(await windows(desktopCapturer), target);
  signal.throwIfAborted();
  if (preview !== target || performance.now() >= target.until) fail("screen");
  selected = Object.freeze({ id: target.id, title: target.title });
  preview = undefined;
  options.clear();
  return target.title;
}
