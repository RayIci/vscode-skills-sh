import type { ExtensionContext } from "vscode";
import { createPanelActions } from "./host/actions";
import { CatalogClient } from "./host/catalog";
import { registerManager } from "./host/panel";

export function activate(context: ExtensionContext) {
  const catalog = new CatalogClient();
  registerManager(context, () => createPanelActions(context, catalog));
}
