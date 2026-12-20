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
