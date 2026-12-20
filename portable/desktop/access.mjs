import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u);
const item = z.strictObject({
  role: z.enum(["button", "tab", "group", "menu", "field", "check", "link"]),
  name: label,
  path: z.array(z.number().int().min(0).max(511)).max(16),
  enabled: z.boolean(),
});
const snapshot = z.strictObject({
  pid: z.number().int().positive(),
  app: label,
  title: label,
  items: z.array(item).max(100),
});
let state;
export function clearAccess() {
  state = undefined;
}
export function reviewAccess(value) {
  const view = snapshot.parse(value);
  const entries = new Map();
  const items = view.items.map((control) => {
    const id = randomUUID();
    const actionable =
      control.enabled &&
      control.role === "button" &&
      /^(?:zoom in|zoom out|show sidebar|hide sidebar|yakınlaştır|uzaklaştır|kenar çubuğunu göster|kenar çubuğunu gizle)$/u.test(
        control.name.toLocaleLowerCase("tr-TR").replace("zoom ın", "zoom in"),
      ) &&
      view.items.filter(
        (i) => i.name === control.name && i.role === control.role,
      ).length === 1;
    if (actionable) entries.set(id, control);
    return { id, role: control.role, name: control.name, actionable };
  });
  return {
    title: view.title,
    app: view.app,
    pid: view.pid,
    entries,
    items,
    expires: performance.now() + 60000,
  };
}

export async function accessTool(
  req,
  { signal, win, choose, fail, confirm, native },
) {
  const previous = state;
  clearAccess();
  let payload = {};
  if (req.action === "press") {
    const control = previous?.entries.get(req.id);
    if (!control || performance.now() >= previous.expires) return fail("stale");
    payload = {
      pid: previous.pid,
      app: previous.app,
      title: previous.title,
      control,
    };
    await confirm(
      choose("Düğmeyi etkinleştir?", "Activate button?") +
        "\n" +
        previous.app +
        " · " +
        previous.title +
        "\n" +
        control.name +
        "\n" +
        choose(
          "Onaydan sonra 3 saniye içinde aynı pencereye geç.",
          "Switch to the same window within 3 seconds of confirmation.",
        ),
    );
  } else if (req.action === "scan") {
    await confirm(
      choose(
        "Yerel erişilebilirlik etiketlerini oku? Onaydan sonra 3 saniye içinde hedef pencereye geç. Alan değerleri okunmaz.",
        "Read local accessibility labels? Switch to your target window within 3 seconds of confirmation. Field values are excluded.",
      ),
    );
  } else return fail("invalid");
  signal.throwIfAborted();
  await delay(3000, undefined, { signal });
  if (req.action === "press" && performance.now() >= previous.expires)
    return fail("stale");
  if (win.isFocused()) return fail("focus");
  try {
    const mac = process.platform === "darwin";
    const result = await native(
      mac ? join(process.resourcesPath, "talon-access") : "/usr/bin/python3",
      mac ? [] : ["-I", join(process.resourcesPath, "access.py")],
      Buffer.from(JSON.stringify(payload)),
      AbortSignal.any([
        signal,
        AbortSignal.timeout(
          req.action === "press"
            ? Math.max(
                1,
                Math.min(
                  9000,
                  Math.floor(previous.expires - performance.now()),
                ),
              )
            : 9000,
        ),
      ]),
    );
    signal.throwIfAborted();
    if (req.action === "press") {
      if (result !== "ok") throw Error();
      return choose(
        "İstek iletildi. Sonucu kontrol et.",
        "Activation sent. Check the result.",
      );
    }
    state = reviewAccess(JSON.parse(result));
    return JSON.stringify({
      app: state.app,
      title: state.title,
      items: state.items,
    });
  } catch {
    return fail(req.action === "press" ? "stale" : "access");
  }
}
