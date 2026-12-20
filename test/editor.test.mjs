import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { unzipSync, strFromU8 } from "fflate";

const bundle = unzipSync(readFileSync("editor/talon-editor.vsix"));
const entry = strFromU8(bundle["extension/entry.cjs"]);

test("Editör paketi kaynakla aynı", () => {
  assert.equal(entry, readFileSync("editor/entry.cjs", "utf8"));
  const metadata = strFromU8(bundle["extension/package.json"]);
  assert.equal(metadata, readFileSync("editor/package.json", "utf8"));
  assert.ok(
    strFromU8(bundle["extension.vsixmanifest"]).includes(
      'Version="' + JSON.parse(metadata).version + '"',
    ),
  );
});

test("Dil hizmeti, konum sınırı ve terminal olayları", async () => {
  const calls = new Map(),
    opened = [],
    messages = [],
    status = {
      show() {
        this.visible = true;
      },
      hide() {
        this.visible = false;
      },
    };
  const uri = { scheme: "file", fsPath: "C:\\app\\a.ts" },
    range = { start: { line: 9 } };
  let changed, integrated;
  const api = {
    env: {},
    StatusBarAlignment: { Left: 1 },
    workspace: {
      asRelativePath: () => "a.ts",
      getWorkspaceFolder: (u) => u === uri,
    },
    commands: {
      registerCommand: (key, cb) => calls.set(key, cb),
      executeCommand: async (key) =>
        ({
          "vscode.executeWorkspaceSymbolProvider": [],
          "vscode.executeDocumentSymbolProvider": [
            {
              name: "outer",
              children: [{ name: "target", selectionRange: range }],
            },
          ],
          "vscode.executeReferenceProvider": [
            { uri: { scheme: "file", fsPath: "C:\\other.ts" }, range },
            { uri, range },
          ],
        })[key],
    },
    window: {
      createStatusBarItem: () => status,
      onDidChangeActiveTerminal: (cb) => (changed = cb),
      onDidChangeTerminalShellIntegration: (cb) => (integrated = cb),
      activeTextEditor: {
        document: { uri },
        selection: { active: range.start },
      },
      showInputBox: async () => "target",
      showQuickPick: async (rows) => {
        assert.equal(rows.length, 1);
        return rows[0];
      },
      showTextDocument: (u, o) => opened.push([u, o.selection]),
      showInformationMessage: (m, o) => messages.push(o?.detail ?? m),
      showErrorMessage: (m) => assert.fail(m),
    },
  };
  const exports = {};
  runInNewContext(entry, {
    exports,
    require: (key) => {
      assert.equal(key, "vscode");
      return api;
    },
  });
  exports.activate({ subscriptions: [] });
  assert.equal(status.visible, false);
  await calls.get("talon.symbol")();
  await calls.get("talon.references")();
  assert.deepEqual(opened, [
    [uri, range],
    [uri, range],
  ]);
  api.window.activeTerminal = {
    name: "shell",
    creationOptions: { shellPath: "C:\\PowerShell\\pwsh.exe" },
  };
  changed();
  assert.match(status.text, /pwsh.exe.*Dizin bilinmiyor/);
  api.window.activeTerminal.shellIntegration = {
    cwd: { scheme: "vscode-remote", path: "/home/test/$(lock)" },
  };
  integrated();
  assert.match(status.text, /Uzak dizin/);
  assert.ok(!status.text.includes("$(lock)"));
  await calls.get("talon.environment")();
  assert.match(messages[0], /\/home\/test/);
  api.env.remoteName = "ssh-remote";
  api.env.shell = "/usr/bin/bash";
  api.window.activeTerminal = {
    name: "example",
    creationOptions: { cwd: { scheme: "file", fsPath: "C:\app" } },
  };
  changed();
  assert.match(status.text, /belirsiz.*Varsayılan.*bash.*başlangıç/);
  api.window.activeTerminal.shellIntegration = {
    cwd: { scheme: "file", authority: "share", fsPath: "folder" },
  };
  integrated();
  assert.match(status.text, /Ağ dizini/);
  api.commands.executeCommand = async () =>
    Array.from({ length: 5100 }, (_, line) => ({
      name: "target",
      location: { uri, range: { start: { line } } },
    }));
  let index = 0;
  api.window.showQuickPick = async (rows) => {
    index++;
    return index < 34 ? rows.find((r) => r.delta === 1) : rows[149];
  };
  await calls.get("talon.symbol")();
  assert.equal(opened.at(-1)[1].start.line, 5099);
  api.window.activeTerminal = undefined;
  changed();
  assert.equal(status.visible, false);
});
