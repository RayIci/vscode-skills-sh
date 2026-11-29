import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { parseAction, themeMode, type HostMessage, type RequestName } from "../shared/protocol";

const themeKey = "skills-manager.theme.v1";
export const panelType = "skillsManager";

export interface PanelActions {
  run(name: RequestName, payload: unknown, signal: AbortSignal): Promise<unknown>;
  dispose(): void;
}

export function registerManager(context: vscode.ExtensionContext, createActions: () => PanelActions) {
  let current: vscode.WebviewPanel | undefined;

  function attach(panel: vscode.WebviewPanel) {
    current = panel;
    const actions = createActions();
    const running = new Map<number, AbortController>();
    const assets = vscode.Uri.joinPath(context.extensionUri, "dist", "webview");
    panel.webview.options = { enableScripts: true, localResourceRoots: [assets] };
    panel.webview.html = html(panel.webview, assets);
    const send = (message: HostMessage) => panel.webview.postMessage(message);
    const state = () => {
      void send({
        type: "state",
        theme: themeMode(context.globalState.get(themeKey)),
        folders: (vscode.workspace.workspaceFolders ?? [])
          .filter((folder) => folder.uri.scheme === "file")
          .map((folder) => ({
            uri: folder.uri.toString(),
            name: folder.name,
            displayPath: folder.uri.fsPath,
          })),
        trusted: vscode.workspace.isTrusted,
      });
    };
    let themeWrite = Promise.resolve();
    const listener = panel.webview.onDidReceiveMessage(async (raw: unknown) => {
      const message = parseAction(raw);
      if (!message) return;
      if (message.type === "ready") return state();
      if (message.type === "theme") {
        const mode = message.mode;
        themeWrite = themeWrite
          .then(() => context.globalState.update(themeKey, mode))
          .catch(() => {
            void vscode.window.showWarningMessage("Skills Manager could not save the theme preference.");
            state();
          });
        return;
      }
      if (message.type === "cancel") {
        running.get(message.id)?.abort();
        return;
      }
      if (running.has(message.id)) return;
      const controller = new AbortController();
      running.set(message.id, controller);
      try {
        const value = await actions.run(message.name, message.payload, controller.signal);
        if (!controller.signal.aborted) await send({ type: "result", id: message.id, ok: true, value });
      } catch (error) {
        if (!controller.signal.aborted) {
          await send({ type: "result", id: message.id, ok: false, error: error instanceof Error ? error.message : "The request failed." });
        }
      } finally {
        running.delete(message.id);
      }
    });
    const folders = vscode.workspace.onDidChangeWorkspaceFolders(state);
    const trust = vscode.workspace.onDidGrantWorkspaceTrust(state);
    panel.onDidDispose(() => {
      if (current === panel) current = undefined;
      listener.dispose();
      folders.dispose();
      trust.dispose();
      for (const controller of running.values()) controller.abort();
      actions.dispose();
    });
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("skillsManager.open", () => {
      if (current) {
        current.reveal();
        return;
      }
      // Opening a skill file switches editor tabs. Keep the review and its in-flight requests alive.
      attach(vscode.window.createWebviewPanel(panelType, "Skills Manager", vscode.ViewColumn.Active, {
        retainContextWhenHidden: true,
      }));
    }),
    vscode.window.registerWebviewPanelSerializer(panelType, {
      async deserializeWebviewPanel(panel) {
        if (current) {
          panel.dispose();
          current.reveal();
        } else attach(panel);
      },
    }),
  );
}

function html(webview: vscode.Webview, assets: vscode.Uri) {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(assets, "webview.js"));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(assets, "webview.css"));
  const nonce = randomBytes(24).toString("base64url");
  return `<!doctype html>
<html lang="en" data-theme="vscode">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <link rel="stylesheet" href="${css}">
  <title>Skills Manager</title>
</head>
<body><div id="root"></div><script type="module" nonce="${nonce}" src="${script}"></script></body>
</html>`;
}
