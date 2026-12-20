import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { randomUUID } from "node:crypto";

async function system(platform, root) {
  const b = await build({
    entryPoints: ["portable/desktop/system-tools.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
    define: {
      "process.platform": JSON.stringify(platform),
      "process.resourcesPath": '"/fixture"',
    },
    plugins: [
      {
        name: "offline",
        setup(builder) {
          if (root)
            builder.onLoad(
              { filter: /system-tools\.mjs$/ },
              async ({ path }) => ({
                contents: (await readFile(path, "utf8"))
                  .replace('"/usr/share/applications"', JSON.stringify(root))
                  .replace(
                    '"/usr/local/share/applications"',
                    JSON.stringify(join(root, "missing")),
                  ),
              }),
            );

          builder.onResolve({ filter: /^electron$/ }, () => ({
            path: "electron",
            namespace: "test",
          }));
          builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents: "export const dialog={},shell={}",
          }));
        },
      },
    ],
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(b.outputFiles[0].contents).toString("base64")
  );
}
const linux = await system("linux");
function harness(module, native) {
  const opts = {
    native,
    choose: (tr, en) => en,
    confirm: async () => {},
    signal: new AbortController().signal,
    fail: (k) => {
      throw Error(k);
    },
  };
  return async (action, more = {}) =>
    JSON.parse(
      await module.systemTool({ type: "system", action, ...more }, opts),
    );
}
test("Window layout uses work area coordinates and density", () => {
  assert.deepEqual(
    linux.placement({ x: -1200, y: 25, width: 1200, height: 800 }, "right", 2),
    { x: -1200, y: 50, width: 1200, height: 1600 },
  );
});
test("Audio updates check identity, read back levels and reject replay", async () => {
  let index = 4,
    level = 65536,
    changes = 0;
  const call = harness(linux, async (_, args) => {
    if (args[0] === "set-sink-volume") {
      changes++;
      level = 32768;
      return "";
    }
    return args.at(-1) === "sinks"
      ? JSON.stringify([
          { index, name: "Test", volume: { mono: { value: level } } },
        ])
      : "[]";
  });
  const {
    items: [{ id }],
  } = await call("audio");
  index++;
  await assert.rejects(call("volume", { id, level: 50 }), /stale/);
  index--;
  await call("volume", { id, level: 50 });
  await assert.rejects(call("volume", { id, level: 50 }), /stale/);
  assert.equal(changes, 1);
});
test("CUPS resume only accepts the enumerated job and revalidates it", async () => {
  const commands = [];
  const call = harness(linux, async (path, args) => {
    if (path.endsWith("/lp")) commands.push(args);
    return args[0] === "-W" ? "Desk-17 fixture 1024" : "";
  });
  const {
    items: [{ id }],
  } = await call("printers");
  await assert.rejects(call("retry", { id: randomUUID() }), /stale/);
  await call("retry", { id });
  assert.deepEqual(commands, [["-i", "Desk-17", "-H", "resume"]]);
});
test("macOS default device switch checks the selected CoreAudio UID again", async () => {
  const mac = await system("darwin");
  let selected = false;
  const call = harness(mac, async (path, args, input) => {
    if (path.endsWith("osascript")) return "33";
    const q = JSON.parse(input);
    if (q.action === "selectOutput") {
      assert.equal(q.device, "uidA");
      selected = true;
      return "ok";
    }
    return JSON.stringify([{ name: "Speaker", id: "uidA", selected }]);
  });
  const {
    items: [{ id }],
  } = await call("audio");
  await call("selectOutput", { id });
  assert.ok(selected);
});

import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("Workspace aliases require catalogue selection and launch approval, reject changed targets", async () => {
  const home = await mkdtemp(join(tmpdir(), "talon-alias-"));
  try {
    const root = join(home, "apps"),
      path = join(root, "Paint.desktop");
    await mkdir(root);
    await writeFile(path, "fixture");
    const mod = await system("linux", root);
    let actions = 0,
      approvals = 0;
    const opts = {
      home,
      choose: (_, en) => en,
      confirm: async () => {
        approvals++;
      },
      signal: new AbortController().signal,
      fail: (k) => {
        throw Error(k);
      },
      native: async (exe, args) => {
        assert.equal(exe, "/usr/bin/gio");
        assert.deepEqual(args, ["launch", path]);
        actions++;
      },
    };
    const request = async (action, params = {}) =>
      JSON.parse(
        await mod.systemTool({ action, type: "system", ...params }, opts),
      );
    await assert.rejects(
      request("setAlias", { id: randomUUID(), alias: "Çizim" }),
      /stale/,
    );
    const {
      items: [{ id }],
    } = await request("apps");
    await assert.rejects(request("setAlias", { id, alias: "system" }), /alias/);
    await request("setAlias", { id, alias: "Çizim" });
    const cmd = (text) => mod.launchAlias({ text }, opts);
    const before = approvals;
    assert.match(
      await mod.launchAlias({ text: "ÇİZİM aç", preview: true }, opts),
      /Preview/,
    );
    assert.equal(approvals, before);
    assert.equal(actions, 0);
    await cmd("open çizim");
    assert.equal(actions, 1);
    assert.equal(approvals, before + 1);
    await assert.rejects(cmd("çizim, system"), /commands/);
    await assert.rejects(
      mod.launchAlias(
        { text: "çizim" },
        { ...opts, confirm: async () => writeFile(path, "changed") },
      ),
      /stale/,
    );
    assert.equal(actions, 1);
    const {
      items: [alias],
    } = await request("aliases");
    await request("removeAlias", { id: alias.id });
    await assert.rejects(cmd("çizim"), /commands/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

import { removable, usbList, eject } from "../portable/desktop/system-usb.mjs";
const usb = {
  type: "disk",
  name: "sdc",
  serial: "demo",
  rm: true,
  hotplug: true,
  tran: "usb",
  size: 128,
  mountpoints: [null],
  children: [
    {
      name: "sdc1",
      pkname: "sdc",
      type: "part",
      mountpoints: ["/media/demo/card"],
      uuid: "test",
      fstype: "vfat",
    },
  ],
};
const lsblk = (d) => JSON.stringify({ blockdevices: [d] });
const usbDisk = removable(lsblk(usb))[0];
test("USB extraction rejects system volumes, internal and ambiguous devices", () => {
  assert.ok(usbDisk);
  for (const patch of [
    { tran: "sata" },
    { serial: null },
    { rm: false },
    { hotplug: false },
    { children: [...usb.children, ...usb.children] },
    { mountpoints: ["/"] },
  ]) {
    assert.deepEqual(removable(lsblk({ ...usb, ...patch })), []);
  }
  for (const mount of ["/", "/boot", "/home", "/var", "[SWAP]"]) {
    assert.deepEqual(
      removable(
        lsblk({
          ...usb,
          children: [{ ...usb.children[0], mountpoints: [mount] }],
        }),
      ),
      [],
    );
  }
});
test("Busy USB, changed serial and remount block power off", async () => {
  const signal = new AbortController().signal;
  for (const mode of ["busy", "changed", "remounted", "clean"]) {
    let mounted = true,
      commands = [];
    const run = async (cmd, ...args) => {
      if (cmd === "lsblk") {
        if (args[0] === "-n") return "sda";
        const d = structuredClone(usb);
        if (mode === "changed") d.serial = "different";
        if (!mounted) d.children[0].mountpoints = [null];
        return lsblk(d);
      }
      commands.push(args[0]);
      if (mode === "busy") throw Error("busy");
      if (mode !== "remounted") mounted = false;
    };
    if (mode === "clean") await eject(false, usbDisk, run, signal);
    else await assert.rejects(eject(false, usbDisk, run, signal));
    assert.equal(commands.includes("power-off"), mode === "clean");
  }
});
test("macOS external disk requires a removable USB volume and explicit approval", async () => {
  const transport = (protocol) => async (_, action, name) => {
    if (action === "list")
      return "/dev/disk8 (external, physical):\n  1: FAT32 Test disk8s1";
    return name === "disk8"
      ? "Device Location: External\nRemovable Media: Removable\nProtocol: " +
          protocol +
          "\nWhole: Yes"
      : "Part of Whole: disk8\nVolume UUID: test\nMounted: Yes\nMount Point: /Volumes/Test";
  };
  assert.equal((await usbList(true, transport("USB"))).length, 1);
  assert.equal((await usbList(true, transport("SATA"))).length, 0);
  let denied = false;
  const opts = {
    choose: (_, en) => en,
    confirm: async () => {
      if (denied) throw Error("cancelled");
    },
    fail: (k) => {
      throw Error(k);
    },
    signal: new AbortController().signal,
    native: async (cmd, args) => {
      assert.equal(cmd, "/usr/bin/lsblk");
      return args[0] === "-J" ? lsblk(usb) : "sdc";
    },
  };
  const {
    items: [{ id }],
  } = JSON.parse(await linux.systemTool({ action: "devices" }, opts));
  denied = true;
  await assert.rejects(
    linux.systemTool({ action: "eject", id }, opts),
    /cancelled/,
  );
});

test("Package catalog filters invalid IDs and refuses launches after removal", async () => {
  let available = true;
  const call = harness(linux, async (path) =>
    path.endsWith("/flatpak") && available
      ? "org.example.Draw\n../bad\n--invalid"
      : "",
  );
  const { items } = await call("packages");
  assert.equal(items.length, 1);
  assert.match(items[0].name, /org.example.Draw/);
  available = false;
  await assert.rejects(call("packageOpen", { id: items[0].id }), /stale/);
});
test("Window bookmark will not focus a title that changed since capture", async () => {
  const opts = {
    signal: new AbortController().signal,
    win: { isFocused: () => false },
    choose: (_, en) => en,
    fail: (k) => {
      throw Error(k);
    },
    confirm: async () => {},
    native: async (_exe, _args, raw) => {
      const req = JSON.parse(raw);
      const target = {
        pid: 1,
        app: "fixture",
        x: 0,
        y: 0,
        width: 2,
        height: 2,
        token: "fixture",
        title: "Original",
      };
      assert.notEqual(req.action, "focus");
      return JSON.stringify(
        req.action === "active" ? target : [{ ...target, title: "New title" }],
      );
    },
  };
  await linux.systemTool({ action: "bookmark" }, opts);
  await assert.rejects(
    linux.systemTool({ action: "returnWindow" }, opts),
    /stale/,
  );
});
test("Grid tiles preserve all work area pixels on negative-origin displays", () => {
  for (let n = 2; n <= 6; n++) {
    const area = { x: -1301, y: 12, width: 1301, height: 997 };
    const cells = linux.grid(area, n, 2);
    assert.equal(cells.length, n);
    assert.equal(
      cells.reduce((sum, c) => sum + c.width * c.height, 0),
      1301 * 997 * 4,
    );
    assert.equal(cells.at(-1).x + cells.at(-1).width, 0);
  }
});
test("Window groups require fresh, unique snapshots and stop after a failed move", async () => {
  const rows = [1, 2, 3].map((pid) => ({
    token: String(pid),
    pid,
    app: "Test",
    title: "Editor " + pid,
    x: 0,
    y: 0,
    width: 400,
    height: 400,
  }));
  const moved = [];
  const opts = {
    choose: (_, en) => en,
    fail: (k) => {
      throw Error(k);
    },
    signal: new AbortController().signal,
    confirm: async () => {},
    screen: {
      getAllDisplays: () => [
        {
          id: 1,
          scaleFactor: 1,
          workArea: { x: 0, y: 0, width: 1200, height: 900 },
        },
      ],
    },
    native: async (_, __, buf) => {
      const req = JSON.parse(buf);
      if (req.action === "list") return JSON.stringify(rows);
      moved.push(req.target.pid);
      return moved.length === 2 ? "failed" : "ok";
    },
  };
  const ids = async () =>
    JSON.parse(await linux.systemTool({ action: "windows" }, opts)).items.map(
      (i) => i.id,
    );
  const tile = (ids) =>
    linux.systemTool({ action: "tile", ids, display: 1 }, opts);
  const initial = await ids();
  await assert.rejects(tile([initial[0], initial[0]]), /invalid/);
  rows[1].title = "Other";
  await assert.rejects(tile(initial), /stale/);
  assert.deepEqual(moved, []);
  assert.match(await tile(await ids()), /1\/3 verified/);
  assert.deepEqual(moved, [1, 2]);
});
