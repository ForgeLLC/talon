import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
const source = await build({
  entryPoints: ["portable/desktop/bar.mjs"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [
    {
      name: "mock",
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({
          path: "electron",
          namespace: "mock",
        }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
          contents: `
const d=[{id:1,workArea:{x:-1200,y:0,width:1200,height:900}},{id:2,workArea:{x:0,y:50,width:1800,height:1200}}];
export const screen={getAllDisplays:()=>d,getDisplayMatching:b=>b.x<0?d[0]:d[1]},Notification={},shell={},globalShortcut={register:k=>!k.endsWith("F9"),unregister:()=>{}}
`,
        }));
      },
    },
  ],
});
const mod = await import(
  "data:text/javascript;base64," +
    Buffer.from(source.outputFiles[0].contents).toString("base64")
);
let bounds = { x: 0, y: 18, width: 820, height: 720 };
const win = {
  getBounds: () => bounds,
  setBounds: (b) => (bounds = b),
  isDestroyed: () => false,
};
const call = async (action, extra = {}) =>
  JSON.parse(
    await mod.bar(
      { action, ...extra },
      {
        win,
        fail: (k) => {
          throw Error(k);
        },
      },
    ),
  );
test("Dock remembers width and bottom anchor across displays and collapse", async () => {
  await call("layout", { display: 1, width: 680, edge: "bottom" });
  assert.deepEqual(bounds, { x: -940, y: 162, width: 680, height: 720 });
  mod.resizeBar(win, false);
  assert.equal(bounds.y, 812);
  await call("layout", { display: 2, width: 960, edge: "top" });
  mod.resizeBar(win, true);
  assert.equal(bounds.width, 960);
  await call("locate", { display: 1 });
  assert.equal(bounds.y, 162);
  assert.equal(bounds.width, 680);
});
test("Shortcut registration collision preserves previous binding through lock", async () => {
  await call("shortcut", { key: "F8" });
  await assert.rejects(call("shortcut", { key: "F9" }), /shortcut/);
  assert.equal((await call("status")).key, "F8");
  mod.resetBar();
  assert.equal((await call("status")).shortcut, false);
  mod.resumeBar(win);
  assert.equal((await call("status")).shortcut, true);
  await call("disable");
});
test("Banner helper restores defaults and explicit preferences on closed parent pipe, avoids pre-muted sessions", () => {
  const stub = `
import select
select.select=lambda *args:([0],[],[])
class Settings:
    state=initial
    @staticmethod
    def new(_):return Settings()
    def is_writable(self,_):return True
    def get_user_value(self,_):return old
    def get_boolean(self,_):return self.state
    def set_boolean(self,_,value):
        self.state=value
        print(value)
        return True
    def reset(self,_):
        self.state=True
        print('reset')
    @staticmethod
    def sync():pass
class Gio:
    Settings=Settings
`;
  for (const [initial, old, expected] of [
    ["True", "None", "False ready reset"],
    ["True", "True", "False ready True"],
    ["False", "None", ""],
  ]) {
    const output = spawnSync(
      process.platform === "win32" ? "python" : "python3",
      [
        "-I",
        "-c",
        "initial=" +
          initial +
          ";old=" +
          old +
          "\n" +
          mod.bannerScript.replace("from gi.repository import Gio", stub),
        "15",
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    assert.equal(output.status, expected ? 0 : 1, output.stderr);
    assert.equal(output.stdout.trim().replace(/\s+/g, " "), expected);
  }
});
test("Dock moves one axis at a time on a negative origin screen and restores after maximize", async () => {
  bounds = { x: -1000, y: 50, width: 680, height: 720 };
  for (const [direction, x, y] of [
    ["left", -1188, 50],
    ["top", -1188, 12],
    ["right", -692, 12],
    ["bottom", -692, 168],
    ["center", -940, 168],
  ]) {
    await call("move", { direction });
    assert.deepEqual(bounds, { x, y, width: 680, height: 720 });
  }
  const old = { ...bounds };
  assert.equal((await call("maximize")).maximized, true);
  assert.deepEqual(bounds, { x: -1200, y: 0, width: 1200, height: 900 });
  assert.equal((await call("maximize")).maximized, false);
  assert.deepEqual(bounds, old);
  let minimized = false;
  win.minimize = () => {
    minimized = true;
  };
  await call("minimize");
  assert.ok(minimized);
  await call("maximize");
  mod.resizeBar(win, false);
  assert.equal(bounds.width, 242);
  assert.equal((await call("status")).maximized, false);
});
