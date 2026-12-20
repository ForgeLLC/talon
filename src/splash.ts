import { invoke } from "@tauri-apps/api/core";
import { createScene } from "./scene";
import mark from "../assets/mark-white.svg";

const stage = document.querySelector<HTMLDivElement>("#stage")!;
function reveal(animate: boolean) {
  void invoke("reveal", { animate });
}
if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
  reveal(false);
} else {
  try {
    const release = createScene(
      stage,
      true,
      { paused: false, active: false, skip: false },
      () => {},
      () =>
        queueMicrotask(() => {
          release();
          reveal(true);
        }),
    );
  } catch {
    const logo = new Image();
    logo.src = mark;
    logo.className = "anchor";
    stage.replaceChildren(logo);
    setTimeout(() => reveal(true), 1940);
  }
}

window.addEventListener("contextmenu", (event) => event.preventDefault());
