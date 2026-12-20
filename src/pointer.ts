import { paint, type Annotation } from "./annotation";
import mark from "../assets/mark-white.svg?raw";
import { invoke } from "@tauri-apps/api/core";
const node = document.getElementById("cursor")!;
const svg = new DOMParser().parseFromString(
  mark,
  "image/svg+xml",
).documentElement;
const arrow = svg.querySelectorAll("path")[1];
svg.replaceChildren(arrow);
node.append(document.importNode(svg, true));
const logo = node.querySelector("svg")!;
const shape = logo.querySelector("path")!;
const box = shape.getBBox();
logo.setAttribute("viewBox", [box.x, box.y, box.width, box.height].join(" "));
shape.setAttribute("fill", "#87beff");
shape.setAttribute("stroke", "#f3f7ff");
shape.setAttribute("stroke-linejoin", "round");
shape.setAttribute("stroke-width", "55");
const labels: Record<string, string> = {
  read: "Oku",
  down: "Aşağı",
  up: "Yukarı",
  back: "Geri",
  forward: "İleri",
  next: "Sonraki",
  previous: "Önceki",
  new: "Yeni sekme",
  refresh: "Yenile",
  click: "Aç",
  home: "En üst",
  end: "En alt",
  zoomIn: "Yakınlaştır",
  zoomOut: "Uzaklaştır",
  reset: "Sıfırla",
};
window.addEventListener("point", (event) => {
  void invoke<{ large?: boolean; contrast?: boolean; motion?: boolean }>(
    "preferences",
  ).then((p) => {
    node.style.scale = p.large ? "1.25" : "1";
    node.style.filter = p.contrast ? "contrast(2)" : "none";
    document.body.dataset.still = String(p.motion === false);
  });
  const action = (event as CustomEvent<string>).detail;
  const reduced =
    document.body.dataset.still === "true" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.querySelector("span")!.textContent = "Talon · " + labels[action];
  for (const anim of document.getAnimations()) anim.cancel();
  const x = ["next", "forward"].includes(action) ? -90 : 75;
  const y = ["down", "end"].includes(action) ? -77 : 48;
  node.animate(
    [
      {
        opacity: 0,
        transform: reduced ? "none" : "translate(" + x + "px," + y + "px)",
      },
      { opacity: 1, offset: 0.2, transform: "none" },
      { opacity: 1, offset: 0.75, transform: "none" },
      { opacity: 0, transform: "none" },
    ],
    { duration: 1300, easing: "ease-out" },
  );
  if (!reduced)
    node.querySelector("b")!.animate(
      [
        { opacity: 1, transform: "scale(.2)" },
        { opacity: 0, transform: "scale(1.25)" },
      ],
      { delay: 180, duration: 530 },
    );
});
document.addEventListener("contextmenu", (e) => e.preventDefault());

const canvas = document.querySelector<HTMLCanvasElement>("#marks")!;
window.addEventListener("point", () => {
  canvas.width = 1;
  canvas.height = 1;
});
let drawing: Annotation | undefined;
function redraw() {
  if (!drawing) return;
  canvas.width = Math.max(1, Math.round(innerWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.round(innerHeight * devicePixelRatio));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  paint(ctx, drawing, devicePixelRatio);
}
window.addEventListener("clearDrawing", () => {
  drawing = undefined;
  canvas.width = canvas.height = 1;
});
window.addEventListener("drawing", (e) => {
  for (const anim of document.getAnimations()) anim.cancel();
  drawing = (e as CustomEvent<Annotation>).detail;
  redraw();
});
window.addEventListener("resize", redraw);
window.addEventListener("point", () => {
  drawing = undefined;
});

void invoke("pointer_ready");
