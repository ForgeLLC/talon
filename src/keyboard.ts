const accessible = (node: HTMLElement) =>
  !node.closest("[hidden],[inert],[aria-hidden=true]") &&
  !node.matches(":disabled") &&
  node.getClientRects().length > 0 &&
  getComputedStyle(node).visibility === "visible";
const available = (root: ParentNode, selector: string) =>
  Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(accessible);
const permissionTrigger = '.capsule button[aria-label="Ekran erişimi"]';
const quick = '.capsule [aria-label="Hızlı komut"]';
const preferences = 'button[aria-label="Ayarlar"]';
const focus = (target?: HTMLElement) => {
  if (target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
};
let permission: HTMLElement | undefined;
function syncPermissions() {
  const next =
    document
      .querySelector<HTMLElement>(".floating .answer .modes")
      ?.closest<HTMLElement>(".answer") ?? undefined;
  if (next === permission) return;
  const last = permission;
  permission = next;
  const toggle = document.querySelector(permissionTrigger);
  toggle?.setAttribute("aria-expanded", String(!!next));
  if (next) {
    next.setAttribute("role", "dialog");
    next.setAttribute("aria-label", "Ekran erişimi");
    next.setAttribute("aria-live", "off");
    focus(
      available(next, ".modes [aria-pressed=true]")[0] ??
        available(next, "button")[0],
    );
  } else if (
    last &&
    (!document.activeElement ||
      document.activeElement === document.body ||
      last.contains(document.activeElement))
  ) {
    focus(
      available(document, permissionTrigger)[0] ??
        available(document, quick)[0],
    );
  }
}
function take(e: KeyboardEvent) {
  e.preventDefault();
  e.stopPropagation();
}
function routeKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey) return;
  const modal = available(
    document,
    "[role=dialog],[role=alertdialog],dialog[open]",
  ).at(-1);
  if (modal && modal === permission) {
    if (e.ctrlKey) return;
    if (e.key === "Escape") {
      take(e);
      if (!e.repeat)
        available(modal, 'button[aria-label="Yanıtı gizle"]')[0]?.click();
      return;
    }
    const arrow = [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
    ].includes(e.key);
    if (!arrow && e.key !== "Tab") return;
    const controls = available(modal, arrow ? ".modes button" : "button");
    if (!controls.length) return;
    take(e);
    const index = controls.indexOf(document.activeElement as HTMLElement);
    const back = e.shiftKey || e.key === "ArrowLeft" || e.key === "ArrowUp";
    focus(
      controls[
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? controls.length - 1
            : index === -1
              ? 0
              : (index + controls.length + (back ? -1 : 1)) % controls.length
      ],
    );
    return;
  }
  if (modal && !modal.matches(".studio")) return;
  if (
    e.ctrlKey &&
    !e.shiftKey &&
    !modal &&
    (e.code === "Comma" || e.key === ",")
  ) {
    const button = available(document, preferences)[0];
    if (button) {
      take(e);
      if (!e.repeat) {
        button.focus();
        button.click();
      }
    }
    return;
  }
  if (e.key !== "F6" || e.ctrlKey) return;
  const root = modal ?? document;
  const selectors = modal
    ? [
        '[aria-label="Ayar kategorileri"] [role=tab][aria-selected=true]',
        ".studioScroll > [role=tabpanel][data-state=active]",
        ".studioActions .primary",
      ]
    : document.querySelector(".floating")
      ? [quick, ".capsule .talonToggle", ".capsule .grip", permissionTrigger, ".answer button"]
      : [
          '[aria-label="Komut"]',
          preferences,
          '[aria-label="Yüzen çubuğa geç"]',
        ];
  const sections = selectors.flatMap((selector) =>
    available(root, selector).slice(0, 1),
  );
  if (!sections.length) return;
  take(e);
  const index = sections.findIndex((section) =>
    section.contains(document.activeElement),
  );
  const target =
    sections[
      index < 0
        ? 0
        : (index + sections.length + (e.shiftKey ? -1 : 1)) % sections.length
    ];
  focus(target);
}
document.addEventListener("keydown", routeKey, true);
const observer = new MutationObserver(syncPermissions);
observer.observe(document.documentElement, { subtree: true, childList: true });
syncPermissions();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    observer.disconnect();
    document.removeEventListener("keydown", routeKey, true);
  });
