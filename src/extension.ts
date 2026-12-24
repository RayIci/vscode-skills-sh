import type { ExtensionContext } from "vscode";
import { createPanelActions } from "./host/actions";
import { CatalogClient } from "./host/catalog";
import { registerManager } from "./host/panel";
import { registerPreviewDocuments } from "./host/preview-documents";
import { enableSavedSync } from "./host/saved";

export function activate(context: ExtensionContext) {
  enableSavedSync(context.globalState);
  const catalog = new CatalogClient();
  const openPreviewDocument = registerPreviewDocuments(context);
  registerManager(context, () => createPanelActions(context, catalog, openPreviewDocument));
}
