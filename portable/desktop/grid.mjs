export function gridPage(digits) {
  if (!/^[1-9]{0,3}$/.test(digits)) throw Error("invalid");
  let left = 0,
    top = 0,
    size = 100;
  for (const digit of digits) {
    size /= 3;
    left += size * ((Number(digit) - 1) % 3);
    top += size * Math.floor((Number(digit) - 1) / 3);
  }
  const cells = Array.from(
    { length: 9 },
    (_, i) => "<span>" + (i + 1) + "</span>",
  ).join("");
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>body{margin:0}main{position:fixed;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);width:${size}vw;height:${size}vh;left:${left}vw;top:${top}vh;box-shadow:0 0 0 150vmax #0c10174a}span{box-shadow:inset 0 0 0 1px #91c5ff;display:grid;place-items:center;font:700 clamp(12px,${size / 9}vh,28px) system-ui;color:white;text-shadow:0 0 2px #0c1017,0 1px 4px #0c1017;background:#0c101729}</style><main>${cells}</main>`;
}
