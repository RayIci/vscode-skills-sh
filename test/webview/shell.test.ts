import { expect, test } from "bun:test";
import manifest from "../../package.json";
import {
  parseAction,
  restoreView,
  tabs,
  themeMode,
} from "../../src/shared/protocol";

test("editor title and Command Palette use the same registered command", () => {
  const entry = manifest.contributes.commands.find(
    (command) => command.command === "skillsManager.open",
  );
  expect(entry?.category).toBe("Skills");
  expect(entry?.title).toBe("Open Manager");
  expect(manifest.contributes.menus["editor/title"][0]?.command).toBe("skillsManager.open");
});

test("runs in the extension host that owns the workspace files", () => {
  expect(manifest.extensionKind).toEqual(["workspace"]);
});

test("restores the active tab and search after a webview remount", () => {
  expect(restoreView({ tab: "saved", query: "release" })).toEqual({
    tab: "saved",
    query: "release",
  });
  expect(restoreView({ tab: "invalid", query: 42 })).toEqual({
    tab: "discover",
    query: "",
  });
  expect(tabs).toEqual(["discover", "installed", "saved", "recommendations"]);
});

test("starts with the editor theme and accepts explicit overrides", () => {
  expect(themeMode()).toBe("vscode");
  expect(themeMode("light")).toBe("light");
  expect(themeMode("dark")).toBe("dark");
  expect(parseAction({ type: "theme", mode: "custom" })).toBeNull();
  expect(parseAction({ type: "theme", mode: "dark" })).toEqual({
    type: "theme",
    mode: "dark",
  });
});
