import { BrowserWindow, screen } from "electron";
import { randomBytes } from "node:crypto";

let active;
export function clearAnnotation() {
  active?.();
}

// This function runs in the isolated overlay. Its only inputs are text nodes and pointer events.
function draw() {
  const canvas = document.querySelector("canvas");
  const hint = document.querySelector("button");
  const mode = canvas.dataset.mode;
  const label = canvas.textContent;
  const scale = Math.min(
    window.devicePixelRatio || 1,
    2,
    Math.sqrt(16000000 / (innerWidth * innerHeight)),
  );
  canvas.width = Math.round(innerWidth * scale);
  canvas.height = Math.round(innerHeight * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.strokeStyle = "#91c5ff";
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.shadowColor = "#0c1017";
  ctx.shadowBlur = 3;
  let start,
    finished = false;
  function cancel() {
    if (!finished) {
      finished = true;
      document.title = "cancel";
    }
  }
  hint.onclick = cancel;
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") cancel();
  });
  addEventListener("contextmenu", (e) => {
    e.preventDefault();
    cancel();
  });
  canvas.onpointercancel = cancel;
  canvas.onpointerdown = (e) => {
    if (finished || start || e.button !== 0 || !e.isPrimary) return;
    hint.hidden = true;
    canvas.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
  };
  function move(e) {
    if (finished || !start || start.id !== e.pointerId) return;
    const x = e.clientX,
      y = e.clientY;
    if (mode === "pen") {
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (mode === "arrow") {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(x, y);
      const angle = Math.atan2(y - start.y, x - start.x);
      for (const sign of [-1, 1]) {
        ctx.moveTo(x, y);
        ctx.lineTo(
          x - 18 * Math.cos(angle + sign * 0.5),
          y - 18 * Math.sin(angle + sign * 0.5),
        );
      }
      ctx.stroke();
    }
  }
  canvas.onpointermove = move;
  canvas.onpointerup = (e) => {
    if (finished || !start || start.id !== e.pointerId) return;
    move(e);
    if (mode === "label") {
      ctx.font = "600 18px system-ui";
      const w = Math.min(innerWidth - 8, ctx.measureText(label).width + 28);
      const x = Math.max(4, Math.min(innerWidth - w - 4, e.clientX)),
        y = Math.max(4, Math.min(innerHeight - 46, e.clientY));
      ctx.fillStyle = "#0c1017";
      ctx.fillRect(x, y, w, 42);
      ctx.fillStyle = "#f3f7ff";
      ctx.fillText(label, x + 14, y + 27, w - 28);
    } else if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 2) {
      ctx.fillStyle = "#91c5ff";
      ctx.beginPath();
      ctx.arc(start.x, start.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    finished = true;
    document.title = "done";
  };
}
function escapeText(text) {
  return text.replace(/[<>&]/g, (c) => "&#" + c.charCodeAt(0) + ";");
}
function page(mode, label, hint) {
  const nonce = randomBytes(18).toString("base64");
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'nonce-${nonce}';style-src 'nonce-${nonce}';base-uri 'none';form-action 'none'"><title>Talon</title>
 <style nonce="${nonce}">body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh;cursor:crosshair;touch-action:none}button{position:fixed;top:12px;left:50%;transform:translateX(-50%);padding:10px 18px;border:1px solid #91c5ff;border-radius:14px;background:#0c1017;color:#f3f7ff;font:600 15px/1.5 system-ui;cursor:pointer}button:focus-visible{outline:3px solid #91c5ff}</style>
 <canvas data-mode="${mode}">${escapeText(label)}</canvas><button>${escapeText(hint)}</button><script nonce="${nonce}">(${draw.toString()})();</script>`;
}
export async function annotate(req, { win, signal, choose, fail }) {
  clearAnnotation();
  signal.throwIfAborted();
  const display =
    req.display === undefined
      ? screen.getDisplayMatching(win.getBounds())
      : screen.getAllDisplays().find((d) => d.id === req.display);
  if (!display) fail("screen");
  if (
    !["pen", "arrow", "label"].includes(req.mode) ||
    (req.mode === "label" && !req.text.trim())
  )
    fail("invalid");
  const hint =
    (req.mode === "label"
      ? choose("Konum seç", "Pick a position")
      : choose("Çizmek için sürükle", "Drag to draw")) +
    choose(" · Çık (Esc) · 20 sn", " · Exit (Esc) · 20s");
  const layer = new BrowserWindow({
    ...display.bounds,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    skipTaskbar: true,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const events = [
    "display-added",
    "display-removed",
    "display-metrics-changed",
  ];
  let timer,
    settle,
    closed = false,
    complete = false;
  const result = new Promise((resolve) => {
    settle = resolve;
  });
  const close = () => {
    if (closed) return;
    closed = true;
    if (active === close) active = undefined;
    clearTimeout(timer);
    for (const event of events) screen.removeListener(event, close);
    signal.removeEventListener("abort", close);
    win.removeListener("closed", close);
    if (!layer.isDestroyed()) layer.destroy();
    settle(choose("İşaretleme kapandı.", "Drawing closed."));
  };
  active = close;
  for (const event of events) screen.once(event, close);
  signal.addEventListener("abort", close, { once: true });
  win.once("closed", close);
  layer.once("closed", close);
  layer.webContents.once("render-process-gone", close);
  layer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  layer.webContents.on("will-navigate", (e) => e.preventDefault());
  layer.on("page-title-updated", (event, title) => {
    event.preventDefault();
    if (closed || complete) return;
    if (title === "cancel") {
      close();
      return;
    }
    if (title !== "done") return;
    complete = true;
    try {
      layer.setIgnoreMouseEvents(true);
      if (process.platform === "linux") layer.blur();
      else layer.setFocusable(false);
      clearTimeout(timer);
      timer = setTimeout(close, 5500);
      settle(
        choose(
          "İşaret 5,5 saniye görünür. Tıklamalar alttaki uygulamaya geçer.",
          "Visible for 5.5 seconds. Clicks pass through.",
        ),
      );
    } catch {
      close();
    }
  });
  timer = setTimeout(close, 20000);
  try {
    await layer.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(page(req.mode, req.text.trim(), hint)),
    );
    if (!closed) {
      layer.show();
      layer.focus();
      layer.once("blur", () => {
        if (!complete) close();
      });
    }
    return await result;
  } catch {
    close();
    fail("screen");
  }
}
