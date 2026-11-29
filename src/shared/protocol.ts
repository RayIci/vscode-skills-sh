export const tabs = ["discover", "installed", "saved", "recommendations"] as const;
export type Tab = (typeof tabs)[number];
const themes = ["vscode", "light", "dark"] as const;
export type ThemeMode = (typeof themes)[number];

export const requests = [
  "search", "repository", "metadata", "preview", "previewFile", "openPreviewFile", "closePreview",
  "agents", "inventory", "inventoryMetrics", "check", "reviewInstall", "install", "reviewUpdate",
  "update", "reviewRemove", "remove", "inventoryFiles", "readInstalled", "openInstalled", "openExternal",
  "readSaved", "save", "previewCollection", "reviewCollection", "installCollection",
  "reviewRetry", "retryItem", "recommendations", "copy",
] as const;

export type RequestName = (typeof requests)[number];

export type Action =
  | { type: "ready" }
  | { type: "theme"; mode: ThemeMode }
  | { type: "request"; id: number; name: RequestName; payload: unknown }
  | { type: "cancel"; id: number };

export interface FolderInfo {
  uri: string;
  name: string;
  displayPath: string;
}

export interface ViewState {
  tab: Tab;
  query: string;
  folderUri?: string;
}

export type HostMessage =
  | { type: "state"; theme: ThemeMode; folders: FolderInfo[]; trusted: boolean }
  | { type: "result"; id: number; ok: true; value: unknown }
  | { type: "result"; id: number; ok: false; error: string };

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function isTab(value: unknown): value is Tab {
  return tabs.some((tab) => tab === value);
}

function isTheme(value: unknown): value is ThemeMode {
  return themes.some((theme) => theme === value);
}

export function themeMode(value?: unknown): ThemeMode {
  return isTheme(value) ? value : "vscode";
}

export function restoreView(value: unknown): ViewState {
  const state = record(value);
  const tab = isTab(state?.tab) ? state.tab : "discover";
  const query = typeof state?.query === "string" ? state.query.slice(0, 180) : "";
  const view: ViewState = { tab, query };
  if (typeof state?.folderUri === "string") view.folderUri = state.folderUri;
  return view;
}

export function parseAction(value: unknown): Action | null {
  const message = record(value);
  if (!message) return null;
  if (message.type === "ready") return { type: "ready" };
  if (message.type === "theme" && isTheme(message.mode)) {
    return { type: "theme", mode: message.mode };
  }
  if (typeof message.id !== "number" || !Number.isSafeInteger(message.id) || message.id < 1) {
    return null;
  }
  if (message.type === "cancel") return { type: "cancel", id: message.id };
  if (message.type === "request" && requests.some((name) => name === message.name)) {
    return { type: "request", id: message.id, name: message.name as RequestName, payload: message.payload };
  }
  return null;
}
