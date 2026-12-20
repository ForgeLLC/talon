export interface FrameMap {
  ticket: number;
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface Sample {
  x: number;
  y: number;
  t: number;
  button: number;
}
export function mapPoint(f: FrameMap, x: number, y: number): [number, number] {
  if (
    ![f.width, f.height, f.left, f.top, x, y].every(Number.isFinite) ||
    f.left < 0 ||
    f.top < 0 ||
    f.width <= 0 ||
    f.height <= 0 ||
    x < 0 ||
    y < 0 ||
    f.left + x >= f.width ||
    f.top + y >= f.height
  )
    throw Error("Hedef alan dışında.");
  return [(f.left + x + 0.5) / f.width, (f.top + y + 0.5) / f.height];
}
export function infer(samples: Sample[]) {
  if (
    samples.length < 2 ||
    samples.length > 512 ||
    samples.some(
      (p, i) =>
        ![p.x, p.y, p.t].every(Number.isFinite) ||
        (i && p.t < samples[i - 1].t),
    )
  )
    throw Error("İz geçersiz.");
  const first = samples[0],
    last = samples.at(-1)!;
  const distance = Math.hypot(last.x - first.x, last.y - first.y);
  let length = 0,
    minX = first.x,
    maxX = minX,
    minY = first.y,
    maxY = minY;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i],
      b = samples[i - 1];
    length += Math.hypot(a.x - b.x, a.y - b.y);
    minX = Math.min(a.x, minX);
    minY = Math.min(a.y, minY);
    maxX = Math.max(a.x, maxX);
    maxY = Math.max(a.y, maxY);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  if (diagonal < 8)
    return {
      kind:
        first.button === 2
          ? "secondary"
          : last.t - first.t > 500
            ? "hold"
            : "tap",
      minX,
      minY,
      maxX,
      maxY,
    };
  const kind =
    distance < diagonal * 0.22 && length > diagonal * 1.7
      ? "circle"
      : distance > length * 0.88
        ? "drag"
        : "box";
  return { kind, minX, minY, maxX, maxY };
}
export function parseDrawing(command: string) {
  const value = command
    .toLocaleLowerCase("tr-TR")
    .trim()
    .replace(/[.!?]+$/u, "");
  if (value === "çizimi temizle")
    return { kind: "clear", points: [0, 0, 0, 0] };
  const match = value.match(/^ekrana (ok|daire|kutu|çizgi) çiz(?:\s+(.*))?$/u);
  if (!match) return null;
  const points = (match[2] ?? "25 25 75 75").split(/[,\s]+/);
  if (
    points.length !== 4 ||
    points.some((v) => !/^\d{1,3}$/u.test(v) || Number(v) > 100)
  )
    throw "Dört yüzde gir. Örneğin ekrana ok çiz 20 30 60 70.";
  const kind = (
    { ok: "arrow", daire: "circle", kutu: "box", çizgi: "line" } as Record<
      string,
      string
    >
  )[match[1]];
  return { kind, points: points.map((v) => Number(v) / 100) };
}

export function isDoubleTap(last: Sample | undefined, current: Sample) {
  if (!last || last.button !== 0 || current.button !== 0) return false;
  const elapsed = current.t - last.t;
  return (
    elapsed >= 0 &&
    elapsed <= 450 &&
    Math.hypot(last.x - current.x, last.y - current.y) <= 8
  );
}
export function wheelDirection(dx: number, dy: number) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return null;
  return Math.abs(dx) > Math.abs(dy)
    ? dx > 0
      ? "Sağa"
      : "Sola"
    : dy > 0
      ? "Aşağı"
      : "Yukarı";
}
