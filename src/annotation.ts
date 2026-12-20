export interface Annotation {
  kind: string;
  points: number[];
  label?: string;
}

export function paint(
  ctx: CanvasRenderingContext2D,
  drawing: Annotation,
  unit: number,
) {
  const { width, height } = ctx.canvas;
  const coords = drawing.points.map((v, i) => v * (i % 2 ? height : width));
  const [x, y, x2, y2] = coords;
  if (drawing.kind === "text" && drawing.label) {
    ctx.font = "600 " + 18 * unit + "px 'Segoe UI',sans-serif";
    ctx.textBaseline = "middle";
    const lines: string[] = [];
    let line = "";
    const available = Math.max(1, width - 24 * unit);
    for (const letter of drawing.label) {
      if (line && ctx.measureText(line + letter).width > available) {
        lines.push(line);
        line = "";
      }
      line += letter;
    }
    lines.push(line);
    const w = Math.min(
      width,
      Math.max(...lines.map((t) => ctx.measureText(t).width)) + 24 * unit,
    );
    const h = (24 * lines.length + 12) * unit;
    const l = Math.max(0, Math.min(x, width - w)),
      top = Math.max(0, Math.min(y, height - h));
    ctx.fillStyle = "#102543";
    ctx.beginPath();
    ctx.roundRect(l, top, w, h, 8 * unit);
    ctx.fill();
    ctx.fillStyle = "#f3f7ff";
    lines.forEach((t, i) =>
      ctx.fillText(t, l + 12 * unit, top + (18 + i * 24) * unit),
    );
    return;
  }
  const dx = x2 - x,
    dy = y2 - y;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  if (drawing.kind === "pen") {
    ctx.moveTo(x, y);
    for (let i = 2; i < coords.length; i += 2)
      ctx.lineTo(coords[i], coords[i + 1]);
  } else if (drawing.kind === "box") ctx.rect(x, y, dx, dy);
  else if (drawing.kind === "circle")
    ctx.ellipse(
      x + dx / 2,
      y + dy / 2,
      Math.abs(dx / 2),
      Math.abs(dy / 2),
      0,
      0,
      Math.PI * 2,
    );
  else if (drawing.kind === "point") ctx.arc(x, y, 12 * unit, 0, Math.PI * 2);
  else {
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    if (drawing.kind === "arrow") {
      const angle = Math.atan2(dy, dx);
      for (const a of [angle - 0.53, angle + 0.53]) {
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - 24 * unit * Math.cos(a), y2 - 24 * unit * Math.sin(a));
      }
    }
  }
  ctx.strokeStyle = "#102543";
  ctx.lineWidth = 7 * unit;
  ctx.stroke();
  ctx.strokeStyle = "#87beff";
  ctx.lineWidth = 4 * unit;
  ctx.stroke();
}
