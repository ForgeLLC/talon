export function removable(raw) {
  const eligible = [];
  for (const d of JSON.parse(raw).blockdevices) {
    if (
      d.type !== "disk" ||
      d.tran !== "usb" ||
      d.rm !== true ||
      d.hotplug !== true ||
      !d.serial ||
      !/^sd[a-z]{1,3}$/.test(d.name)
    )
      continue;
    const children = d.children || [];
    if (children.length > 1) continue;
    const v = children[0] || d;
    if (
      children.length &&
      (v.type !== "part" ||
        v.pkname !== d.name ||
        !/^sd[a-z]{1,3}[0-9]+$/.test(v.name) ||
        v.children?.length ||
        !Array.isArray(d.mountpoints) ||
        d.mountpoints.some(Boolean))
    )
      continue;
    if (
      !v.uuid ||
      !v.fstype ||
      ["swap", "crypto_LUKS", "LVM2_member", "linux_raid_member"].includes(
        v.fstype,
      ) ||
      !Array.isArray(v.mountpoints)
    )
      continue;
    const mounts = v.mountpoints.filter(Boolean);
    if (
      mounts.length > 1 ||
      mounts.some((m) => !/^\/(?:run\/)?media\/[^/]+(?:\/[^/]+)?$/u.test(m))
    )
      continue;
    eligible.push({
      name: d.name,
      volume: v.name,
      key: JSON.stringify([
        d.name,
        d.serial,
        d.size,
        d["maj:min"],
        v.name,
        v.uuid,
      ]),
      mount: mounts[0] || "",
    });
  }
  return eligible;
}
const fields = (raw) =>
  Object.fromEntries(
    raw.split("\n").flatMap((line) => {
      const split = line.indexOf(":");
      return split < 0
        ? []
        : [[line.slice(0, split).trim(), line.slice(split + 1).trim()]];
    }),
  );
export async function usbList(mac, run) {
  if (!mac)
    return removable(
      await run(
        "lsblk",
        "-J",
        "-b",
        "-o",
        "NAME,TYPE,TRAN,RM,HOTPLUG,PKNAME,UUID,FSTYPE,MOUNTPOINTS,SERIAL,SIZE,MAJ:MIN",
      ),
    );
  const list = await run("diskutil", "list", "external", "physical");
  const result = [];
  for (const block of list.split("/dev/").slice(1, 17)) {
    const name = block.split(" ")[0];
    if (!/^disk\d+$/.test(name)) continue;
    const d = fields(await run("diskutil", "info", name));
    if (
      d["Device Location"] !== "External" ||
      d["Removable Media"] !== "Removable" ||
      d["Protocol"] !== "USB" ||
      d.Whole !== "Yes"
    )
      continue;
    const parts = block.match(/\bdisk\d+s\d+\b/g) || [];
    if (parts.length !== 1) continue;
    const volume = parts[0],
      v = fields(await run("diskutil", "info", volume));
    if (
      v["Part of Whole"] !== name ||
      !v["Volume UUID"] ||
      !["Yes", "No"].includes(v.Mounted)
    )
      continue;
    const mount = v.Mounted === "Yes" ? v["Mount Point"] : "";
    if (v.Mounted === "Yes" && !/^\/Volumes\/[^/]+$/u.test(mount)) continue;
    result.push({
      name,
      volume,
      key: JSON.stringify([name, volume, d["Disk Size"], v["Volume UUID"]]),
      mount,
    });
  }
  return result;
}
export async function eject(mac, device, run, signal) {
  async function current() {
    const found = (await usbList(mac, run)).find(
      (row) => row.key === device.key,
    );
    if (!found) throw Error("stale");
    signal.throwIfAborted();
    return found;
  }
  if ((await current()).mount !== device.mount) throw Error("stale");
  if (mac) await run("diskutil", "eject", device.name);
  else {
    if (device.mount) {
      await run(
        "udisksctl",
        "unmount",
        "--block-device",
        "/dev/" + device.volume,
        "--no-user-interaction",
      );
      if ((await current()).mount) throw Error("verify");
    }
    await run(
      "udisksctl",
      "power-off",
      "--block-device",
      "/dev/" + device.name,
      "--no-user-interaction",
    );
  }
  const raw = mac
    ? await run("diskutil", "list", "external", "physical")
    : await run("lsblk", "-n", "-o", "NAME", "-d");
  if (
    mac
      ? raw.includes("/dev/" + device.name + " ")
      : raw.split(/\s+/).includes(device.name)
  )
    throw Error("verify");
}
