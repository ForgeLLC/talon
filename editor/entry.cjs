const api = require("vscode");

const clean = (value) =>
  String(value)
    .replace(/[\p{C}]/gu, "")
    .replaceAll("$(", "＄(")
    .slice(0, 500);
const leaf = (path) => path.split(/[\\/]/).filter(Boolean).at(-1) || path;

function environment(terminal) {
  const current = terminal.shellIntegration?.cwd;
  const initial = terminal.creationOptions.cwd;
  const uri = current || (typeof initial === "object" ? initial : undefined);
  const cwd = uri ? (uri.scheme === "file" ? uri.fsPath : uri.path) : initial;
  const custom = "pty" in terminal.creationOptions;
  const configured = terminal.creationOptions.shellPath;
  const shell =
    configured ||
    (custom ? "Özel terminal" : api.env.shell || "Kabuk bilinmiyor");
  const fallback = !configured && !custom && api.env.shell;
  const location =
    uri?.scheme === "vscode-remote"
      ? "Uzak dizin"
      : uri?.scheme === "file" && uri.authority && uri.authority !== "localhost"
        ? "Ağ dizini"
        : uri?.scheme === "file" && !api.env.remoteName
          ? "Yerel dizin"
          : uri?.scheme === "file"
            ? "Dosya dizini · konum belirsiz"
            : uri?.scheme
              ? "Sanal dizin"
              : "Ortam doğrulanamadı";
  const suffix = !current && cwd ? " (başlangıç)" : "";
  return {
    text: [
      "$(terminal)",
      location,
      (fallback ? "Varsayılan · " : "") + leaf(shell),
      cwd ? leaf(cwd) + suffix : "Dizin bilinmiyor",
    ]
      .map(clean)
      .join(" · ")
      .replace("＄(terminal)", "$(terminal)"),
    detail: [
      location,
      api.env.remoteName && "Çalışma alanı bağlantısı · " + api.env.remoteName,
      terminal.name,
      (fallback ? "VS Code varsayılan kabuğu · " : "") + shell,
      cwd ? cwd + suffix : "Çalışma dizini bildirilmedi",
      "Kabuk içinde başlatılan SSH oturumları ayrıca algılanamaz.",
    ]
      .filter(Boolean)
      .map(clean)
      .join("\n"),
  };
}

function locations(symbols, document, query) {
  const limit = 25000;
  const pending = [...symbols.slice(0, limit)].reverse();
  const matches = [];
  const seen = new Set();
  while (pending.length && seen.size < limit) {
    const s = pending.pop();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    if (s.children?.length)
      pending.push(...s.children.slice(0, limit - pending.length).reverse());
    const uri = s.location?.uri || s.uri || document?.uri;
    const range = s.selectionRange || s.location?.range || s.range;
    if (
      !uri ||
      !range ||
      !["file", "vscode-remote"].includes(uri.scheme) ||
      !api.workspace.getWorkspaceFolder(uri)
    )
      continue;
    if (query && !s.name?.toLowerCase().includes(query.toLowerCase())) continue;
    const file = clean(api.workspace.asRelativePath(uri));
    matches.push({
      label: clean(s.name || file),
      description: file + " · " + (range.start.line + 1),
      detail: s.containerName ? clean(s.containerName) : undefined,
      uri,
      range,
    });
  }
  return {
    matches,
    limited: !!pending.length || symbols.length > limit || seen.size === limit,
  };
}

async function choose({ matches: items, limited }) {
  if (!items.length)
    return api.window.showInformationMessage(
      limited
        ? "İlk 25.000 adayda eşleşme yok. Aramayı daralt."
        : "Çalışma alanında sonuç yok. Dil desteğini kontrol et.",
    );
  let page = 0;
  const count = Math.ceil(items.length / 150);
  for (;;) {
    const rows = items.slice(page * 150, (page + 1) * 150);
    if (page > 0) rows.push({ label: "Önceki 150 sonuç", delta: -1 });
    if (page + 1 < count) rows.push({ label: "Sonraki sonuçlar", delta: 1 });
    const picked = await api.window.showQuickPick(rows, {
      title:
        "Talon · " +
        (page + 1) +
        " / " +
        count +
        " · " +
        items.length +
        " sonuç" +
        (limited ? " · İlk 25.000 aday" : ""),

      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (picked?.delta) {
      page += picked.delta;
      continue;
    }
    if (picked && api.workspace.getWorkspaceFolder(picked.uri)) {
      await api.window.showTextDocument(picked.uri, {
        selection: picked.range,
      });
    }
    return;
  }
}

exports.activate = function (ctx) {
  const { window, commands } = api;
  function add(name, callback) {
    ctx.subscriptions.push(
      commands.registerCommand("talon." + name, async () => {
        try {
          await callback();
        } catch {
          await window.showErrorMessage(
            "Dil hizmetini, dosyayı ve çalışma alanını denetle.",
          );
        }
      }),
    );
  }
  add("symbol", async () => {
    const name = (
      await window.showInputBox({ prompt: "Sınıf, işlev veya simge adı" })
    )?.trim();
    if (!name || name.length > 128) return;
    const document = window.activeTextEditor?.document;
    const results = await commands.executeCommand(
      "vscode.executeWorkspaceSymbolProvider",
      name,
    );
    let items = locations(results || []);
    if (
      !items.matches.length &&
      document &&
      api.workspace.getWorkspaceFolder(document.uri)
    ) {
      const symbols = await commands.executeCommand(
        "vscode.executeDocumentSymbolProvider",
        document.uri,
      );
      items = locations(symbols || [], document, name);
    }
    await choose(items);
  });
  add("references", async () => {
    const editor = window.activeTextEditor;
    if (!editor || !api.workspace.getWorkspaceFolder(editor.document.uri))
      return window.showInformationMessage(
        "Çalışma alanından bir dosya aç ve simgeyi seç.",
      );
    const refs = await commands.executeCommand(
      "vscode.executeReferenceProvider",
      editor.document.uri,
      editor.selection.active,
    );
    await choose(locations(refs || []));
  });
  add("environment", async () => {
    const terminal = window.activeTerminal;
    if (!terminal) return window.showInformationMessage("Etkin terminal yok.");
    await window.showInformationMessage("Terminal ortamı", {
      modal: true,
      detail: environment(terminal).detail,
    });
  });
  const status = window.createStatusBarItem(
    "talon.environment",
    api.StatusBarAlignment.Left,
    10,
  );
  status.name = "Talon · Terminal ortamı";
  status.command = "talon.environment";
  function update() {
    const terminal = window.activeTerminal;
    if (!terminal) return status.hide();
    const info = environment(terminal);
    status.text = info.text;
    status.tooltip = info.detail;
    status.show();
  }
  ctx.subscriptions.push(
    status,
    window.onDidChangeActiveTerminal(update),
    window.onDidChangeTerminalShellIntegration(update),
  );
  for (const subscribe of [
    window.onDidStartTerminalShellExecution,
    window.onDidEndTerminalShellExecution,
    window.onDidChangeTerminalState,
  ]) {
    if (subscribe) ctx.subscriptions.push(subscribe(update));
  }
  update();
};
