import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
const built = await build({
  entryPoints: ["portable/desktop/action.mjs"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  define: {
    "process.platform": '"linux"',
    "process.resourcesPath": '"/fixture"',
    "process.env.DISPLAY": '":99"',
    "process.env.XDG_SESSION_TYPE": '"x11"',
    "process.env.WAYLAND_DISPLAY": "globalThis.inputTest.wayland",
  },
  plugins: [
    {
      name: "mocked",
      setup(b) {
        b.onResolve({ filter: /^(electron|node:child_process)$/ }, () => ({
          path: "fixture",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents:
            "export const spawn=(...args)=>globalThis.inputTest.spawn(...args), globalShortcut={register:(...args)=>globalThis.inputTest.register(...args),unregister(){}},screen={getCursorScreenPoint:()=>({x:0,y:0})}",
        }));
      },
    },
  ],
});
const { perform } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].contents).toString("base64")
);
function attempt({
  wayland = true,
  deny = false,
  armed = true,
  focused = false,
} = {}) {
  const events = [];
  globalThis.inputTest = {
    wayland,
    register(_, callback) {
      if (armed) queueMicrotask(callback);
      return armed;
    },
    spawn() {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stdin: new PassThrough(),
        kill() {
          this.emit("close", 1);
        },
      });
      child.stdin.on("data", (data) => {
        events.push(data.toString());
        child.emit("close", 0);
      });
      queueMicrotask(() =>
        deny ? child.emit("close", 1) : child.stdout.write("READY\n"),
      );
      return child;
    },
  };
  let focus = 0;
  const run = perform(
    { action: "click", text: "" },
    {
      signal: new AbortController().signal,
      win: { isFocused: () => focused },
      choose: (_, en) => en,
      fail: (k) => {
        throw Error(k);
      },
      confirm: async () => {},
      native: async (_, args) => {
        if (args[0] === "getwindowfocus") return String(++focus);
        if (args[0] === "click") events.push("X11 click");
        return "stable";
      },
    },
  );
  return { run, events };
}
test("Wayland denies input without portal or shortcut permission", async () => {
  for (const settings of [
    { deny: true },
    { armed: false },
    { focused: true },
  ]) {
    const { run, events } = attempt(settings);
    await assert.rejects(run, /desktop|cancelled/);
    assert.deepEqual(events, []);
  }
});
test("Wayland only emits one action after explicit activation", async () => {
  const { run, events } = attempt();
  await run;
  assert.deepEqual(events, ["GO \n"]);
});
test("Changed X11 focus cancels input even with a stationary pointer", async () => {
  const { run, events } = attempt({ wayland: false });
  await assert.rejects(run, /cancelled/);
  assert.deepEqual(events, []);
});
