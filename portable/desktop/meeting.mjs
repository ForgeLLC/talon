import { join } from "node:path";
export function callStatus(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length >= 100)
    return "unknown";
  for (const row of rows) {
    if (
      typeof row?.app !== "string" ||
      typeof row.title !== "string" ||
      row.app.length > 160 ||
      row.title.length > 320
    )
      return "unknown";
    const title = row.title.toLowerCase().replaceAll("\u0307", "").trim();
    const app = row.app.toLowerCase();
    if (
      /zoom|webex|teams|facetime|slack|discord|skype|jitsi/.test(app) &&
      /meeting|in a call|video call|audio call|huddle|görüşme|arama|toplantı|webinar|sharing screen|ekran paylaş/.test(
        title,
      )
    )
      return "meeting";
    if (
      /chrome|chromium|firefox|brave|safari|edge|opera|vivaldi|talon/.test(
        app,
      ) &&
      /meet\s*[-–—]|meet\.google\.com|zoom meeting|webex meeting|teams.*(meeting|call|toplantı)|(meeting|call|toplantı).*teams|jitsi meet|görüşme/.test(
        title,
      )
    )
      return "meeting";
  }
  return "clear";
}
export async function speechStatus(
  enabled,
  signal,
  native,
  platform = process.platform,
  wayland = process.env.WAYLAND_DISPLAY ||
    process.env.XDG_SESSION_TYPE === "wayland",
  resources = process.resourcesPath,
) {
  if (!enabled) return "clear";
  const mac = platform === "darwin";
  if (!mac && (platform !== "linux" || wayland)) return "unknown";
  try {
    const raw = await native(
      mac ? join(resources, "talon-system") : "/usr/bin/python3",
      mac ? [] : ["-I", join(resources, "system.py")],
      Buffer.from(JSON.stringify({ action: "list" })),
      AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    );
    signal.throwIfAborted();
    return callStatus(JSON.parse(raw));
  } catch {
    signal.throwIfAborted();
    return "unknown";
  }
}
