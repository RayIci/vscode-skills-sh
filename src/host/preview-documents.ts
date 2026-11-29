import * as vscode from "vscode";

export type OpenPreviewDocument = (id: string, path: string, text: string) => Promise<void>;

export function registerPreviewDocuments(
  context: Pick<vscode.ExtensionContext, "subscriptions">,
  scheme = "skills-manager-preview",
): OpenPreviewDocument {
  const contents = new Map<string, string>();
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent(uri) {
        const text = contents.get(uri.toString());
        if (text === undefined) throw new Error("Open the skill again to reload this source file.");
        return text;
      },
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (document.uri.scheme === scheme) contents.delete(document.uri.toString());
    }),
  );
  return async (id, path, text) => {
    const uri = vscode.Uri.from({ scheme, authority: id, path: `/${path}` });
    const key = uri.toString();
    contents.set(key, text);
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(document, { preview: true });
    } catch (error) {
      contents.delete(key);
      throw error;
    }
  };
}
