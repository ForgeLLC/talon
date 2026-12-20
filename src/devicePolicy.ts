interface Device {
  kind: string;
  deviceId: string;
}

export function microphoneTarget(
  devices: Device[],
  headset: string,
  desk: string,
) {
  const inputs = devices.filter(
    (d) =>
      d.kind === "audioinput" &&
      d.deviceId &&
      !["default", "communications"].includes(d.deviceId),
  );
  if (
    !headset ||
    ["default", "communications"].includes(headset) ||
    !inputs.length ||
    headset === desk
  )
    return;
  if (inputs.some((d) => d.deviceId === headset)) return "headset";
  if (
    !desk ||
    ["default", "communications"].includes(desk) ||
    inputs.some((d) => d.deviceId === desk)
  )
    return "desk";
}

interface LocalModel {
  id: string;
  name: string;
  model: string;
  url: string;
}
function billions(profile: LocalModel) {
  try {
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(
        new URL(profile.url).hostname,
      )
    )
      return;
    const match = profile.model.match(
      /(?:^|[-_:/])(\d+(?:\.\d+)?)b(?:$|[-_:/])/i,
    );
    if (match && Number(match[1]) > 0) return Number(match[1]);
  } catch {
    return;
  }
}
export function lighterModel(items: LocalModel[], current?: LocalModel) {
  const limit = current && billions(current);
  if (!limit) return;
  return items
    .filter((p) => (billions(p) ?? Infinity) < limit)
    .sort((a, b) => Number(billions(a)) - Number(billions(b)))[0];
}

export function frameInterval(
  active: boolean,
  paused: boolean,
  idleMs: number,
) {
  if (paused) return 500;
  return !active && idleMs >= 8000 ? 250 : 40;
}
