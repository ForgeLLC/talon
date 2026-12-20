import { BrowserWindow, screen, nativeImage } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { atomic } from "./references.mjs";
import { z } from "zod";
let active, candidate;
export function clearVisual(reset = false) {
  active?.();
  if (reset) candidate = undefined;
}
function layer(bounds, html, ms) {
  clearVisual();
  const w = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    focusable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      sandbox: true,
      javascript: false,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  w.setIgnoreMouseEvents(true);
  const close = () => {
    if (active === close) active = undefined;
    if (!w.isDestroyed()) w.destroy();
  };
  active = close;
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  setTimeout(close, ms).unref();
  return w
    .loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          '<meta http-equiv="Content-Security-Policy" content="default-src ' +
            "'none';img-src data:;style-src 'unsafe-inline'" +
            '">' +
            html,
        ),
    )
    .then(() => {
      if (!w.isDestroyed()) w.showInactive();
    })
    .catch((e) => {
      close();
      throw e;
    });
}
export async function replay(win, reduced) {
  const { x, y, width, height } = screen.getDisplayMatching(
    win.getBounds(),
  ).workArea;
  const logo = await readFile(join(__dirname, "mark.svg"));
  const url = "data:image/svg+xml;base64," + logo.toString("base64");
  await layer(
    {
      x: x + Math.round(width / 2) - 76,
      y: y + Math.round(height / 2) - 76,
      width: 152,
      height: 152,
    },
    `<style>body{margin:0}img{position:absolute;width:104px;left:24px;top:24px;filter:drop-shadow(0 2px 6px #102441);animation:${reduced ? "none" : "join .78s both cubic-bezier(.2,.8,.2,1)"}}img:first-child{clip-path:inset(0 50% 0 0);--d:-22px}img:last-child{clip-path:inset(0 0 0 50%);--d:22px}@keyframes join{from{opacity:0;transform:translateX(var(--d)) scale(.85)}60%{opacity:1;transform:none}to{opacity:0;transform:scale(1.04)}}@media(prefers-reduced-motion:reduce){img{animation:none}}</style><img src="${url}"><img src="${url}">`,
    1000,
  );
}
export function editFrame(frame, req) {
  if (!frame || frame.expires < Date.now() || frame.id !== req.id)
    throw Error("screen");
  let img = nativeImage.createFromBuffer(frame.image);
  const size = img.getSize(),
    r = req.rect;
  const x = Math.floor(r.x * size.width),
    y = Math.floor(r.y * size.height);
  const width = Math.min(size.width, Math.ceil((r.x + r.w) * size.width)) - x,
    height = Math.min(size.height, Math.ceil((r.y + r.h) * size.height)) - y;
  if (width < 2 || height < 2) throw Error("screen");
  if (req.action === "crop") {
    img = img.crop({ x, y, width, height });
    const b = frame.region;
    frame.region = {
      x: b.x + (b.w * x) / size.width,
      y: b.y + (b.h * y) / size.height,
      w: (b.w * width) / size.width,
      h: (b.h * height) / size.height,
    };
  } else {
    const bits = img.toBitmap();
    if (bits.length !== size.width * size.height * 4) throw Error("screen");
    for (let i = y; i < y + height; i++)
      bits.fill(
        Buffer.from([0, 0, 0, 255]),
        4 * (i * size.width + x),
        4 * (i * size.width + x + width),
      );
    img = nativeImage.createFromBitmap(bits, size);
  }
  frame.id = randomUUID();
  frame.image = img.toJPEG(86);
  return JSON.stringify({
    id: frame.id,
    image: frame.image.toString("base64"),
  });
}
const counts = z.strictObject({
  right: z.number().int().nonnegative(),
  wrong: z.number().int().nonnegative(),
});
export async function locate(frame, p, answer, home, choose) {
  candidate = undefined;
  if (!frame.display || frame.expires < Date.now()) throw Error("screen");
  const d = screen.getAllDisplays().find((d) => d.id === frame.display.id);
  if (!d || JSON.stringify(d.bounds) !== JSON.stringify(frame.display.bounds))
    throw Error("screen");
  const b = frame.region;
  const x = (b.x + b.w * answer.x) * 100,
    y = (b.y + b.h * answer.y) * 100;
  const key = createHash("sha256")
    .update(JSON.stringify([p.protocol, p.url, p.model]))
    .digest("hex");
  const path = join(home, "calibration-" + key + ".json");
  let state = { right: 0, wrong: 0 };
  try {
    state = counts.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const min = state.wrong > state.right ? 0.9 : 0.7;
  if (answer.confidence < min) throw Error("screen");
  await layer(
    d.bounds,
    `<style>body{margin:0}div{position:absolute;left:${x}%;top:${y}%;transform:translate(-50%,-50%);border:3px solid #91c5ff;width:42px;height:42px;border-radius:50%;box-shadow:0 0 0 2px #0c1017}img{width:27px;margin:18px;filter:drop-shadow(0 1px 2px #0c1017)}</style><div><img src="data:image/svg+xml;base64,${(await readFile(join(__dirname, "mark.svg"))).toString("base64")}"></div>`,
    5000,
  );
  candidate = { id: randomUUID(), path, state, expires: Date.now() + 60000 };
  return JSON.stringify({
    id: candidate.id,
    text:
      choose("Tahmin · ", "Estimate · ") +
      Math.round(answer.confidence * 100) +
      "%",
  });
}
export async function rate(req) {
  const c = candidate;
  candidate = undefined;
  if (!c || req.id !== c.id || Date.now() > c.expires) throw Error("stale");
  c.state[req.correct ? "right" : "wrong"]++;
  await atomic(c.path, JSON.stringify(c.state));
  return c.state.right + " / " + (c.state.right + c.state.wrong);
}

export function markLine(display, r) {
  const d = screen.getAllDisplays().find((x) => x.id === display.id);
  if (!d || JSON.stringify(d.bounds) !== JSON.stringify(display.bounds))
    throw Error("screen");
  return layer(
    d.bounds,
    "<style>div{position:absolute;border-radius:4px;outline:2px solid #91c5ff;box-shadow:0 0 0 3px #0c1017;background:#91c5ff28;left:" +
      r.x * 100 +
      "%;top:" +
      r.y * 100 +
      "%;width:" +
      r.w * 100 +
      "%;height:" +
      r.h * 100 +
      "%}</style><div></div>",
    12000,
  );
}
