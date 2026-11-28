import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import recommendations from "../test/fixtures/recommendations.json";

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    const assets: Record<string, string> = { "/": "index.html", "/webview.js": "webview.js", "/webview.css": "webview.css" };
    return assets[path] ? new Response(Bun.file(join("dist", "webview", assets[path]))) : new Response(null, { status: 404 });
  },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 728 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((entries) => {
    const folder = { name: "fixture", uri: "file:///fixture", displayPath: "/fixture" };
    const entry = {
      id: "pbakaus/impeccable/impeccable", source: "pbakaus/impeccable",
      name: "impeccable", skillName: "impeccable", installs: 8400, url: "https://skills.sh/pbakaus/impeccable/impeccable",
    };
    const scope = { kind: "workspace", folderUri: folder.uri };
    const skill = { source: "https://github.com/pbakaus/impeccable.git", sourceId: entry.source, name: entry.name };
    const codex = { id: "codex", displayName: "Codex", path: ".agents/skills", sharedWith: ["universal"] };
    const installed = {
      name: entry.name, source: entry.source, sourceUrl: null, sourceType: "github", scope,
      path: "/fixture/.agents/skills/impeccable", status: "tracked", agents: ["Codex"], agentIds: ["codex"],
    };
    let state = JSON.parse(sessionStorage.getItem("view") ?? "null");
    let theme = sessionStorage.getItem("theme") ?? "vscode";
    let favorites: unknown[] = [];
    const traffic: unknown[] = [];
    Object.assign(window, {
      traffic,
      acquireVsCodeApi: () => ({
        getState: () => state,
        setState: (data: unknown) => { state = data; sessionStorage.setItem("view", JSON.stringify(data)); },
        postMessage: (message: { type: string; id: number; name: string; mode: string; payload?: Record<string, unknown> }) => {
          traffic.push(message);
          const send = (value: unknown) => window.dispatchEvent(new MessageEvent("message", { data: value }));
          if (message.type === "theme") { theme = message.mode; sessionStorage.setItem("theme", theme); return; }
          if (message.type === "ready") { send({ type: "state", theme, folders: [folder], trusted: true }); return; }
          if (message.type !== "request") return;
          const name = message.name;
          const result = (value: unknown) => send({ type: "result", id: message.id, ok: true, value });
          switch (name) {
            case "search": return result({ status: "ok", skills: [entry] });
            case "repository": return result({ repository: { sourceId: entry.source, source: skill.source }, skills: [{ ref: skill, summary: "Design and refine product interfaces." }] });
            case "metadata": return result(message.payload?.sourceOnly ? 6200 : { visibility: "public", stars: 6200, audits: [{ provider: "socket", risk: "low", url: entry.url }], catalogUrl: entry.url });
            case "preview": return result({
              id: "snapshot", revision: "12345678901234567890", skillPath: "skills/impeccable/SKILL.md", summary: "Design and refine product interfaces.",
              files: [{ path: "SKILL.md", kind: "file" }, { path: "reference/operate.md", kind: "file" }],
              document: { kind: "text", text: "# Impeccable" },
            });
            case "previewFile": return result({ kind: "text", text: "Guide for editor interfaces." });
            case "inventoryFiles": return result([{ path: "SKILL.md" }, { path: "reference/operate.md" }]);
            case "readInstalled": return result({ kind: "text", text: "Installed guide contents." });
            case "agents": return result([codex]);
            case "reviewInstall": return result({ id: "install-token", scope, skills: [skill], agentIds: [codex.id], targets: [codex], conflicts: [], commands: ["npx skills add pbakaus/impeccable"] });
            case "install": return result([{ name: entry.name, status: "installed", scope }]);
            case "inventory": return result((message.payload?.scope as { kind: string })?.kind === "global" ? [] : [installed]);
            case "check": return result((message.payload?.scope as { kind: string })?.kind === "workspace"
              ? { status: "updates", entries: [{ name: entry.name, status: "update" }] } : { status: "current", entries: [] });
            case "readSaved": return result({ version: 1, favorites, repositories: [], collections: [] });
            case "save": favorites = message.payload?.type === "favorite.add" ? [skill] : []; return result({ version: 1, favorites, repositories: [], collections: [] });
            case "recommendations": return result(entries);
            default: return result(true);
          }
        },
      }),
    });
  }, recommendations);

  await page.goto(server.url.href);
  await expect(page.getByRole("heading", { name: "Skills Manager", exact: true })).toBeVisible();
  await expect(page.getByText("Design and refine product interfaces.", { exact: true })).toBeVisible();
  await expect(page.getByText("8.4K installs").first()).toBeVisible();
  await expect(page.getByText("6.2K GitHub stars").first()).toBeVisible();

  await page.getByRole("button", { name: "Choose theme" }).click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1200);
  if (process.env.SKILLS_WEBVIEW_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.SKILLS_WEBVIEW_SCREENSHOTS, "light-wide.png"), animations: "disabled" });
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("tab", { name: "Discover" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Installed" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Installed" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Workspace · 1 update" })).toBeVisible();
  await page.getByRole("button", { name: /impeccable.*Codex/ }).click();
  await expect(page.getByRole("button", { name: "Install globally" })).toBeVisible();
  await page.getByLabel("Installed files").selectOption("reference/operate.md");
  await page.getByRole("button", { name: "Inspect file" }).click();
  await expect(page.getByText("Installed guide contents.")).toBeVisible();

  await page.getByRole("tab", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Review SKILL.md" }).click();
  await page.getByRole("button", { name: "reference/operate.md" }).click();
  await expect(page.getByText("Guide for editor interfaces.")).toBeVisible();
  await page.getByRole("button", { name: "View audit" }).click();
  await expect(page.getByText("socket")).toBeVisible();
  await page.getByRole("button", { name: "Save skill" }).click();
  await expect(page.getByText("Added to favorites.")).toBeVisible();

  await page.getByRole("button", { name: "Install skill", exact: true }).click();
  await page.getByRole("checkbox", { name: /Codex/ }).check();
  await page.getByRole("button", { name: "Review installation" }).click();
  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByText(/Command copied/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm install" }).click();
  await expect(page.getByRole("list", { name: "Installation results" })).toContainText("Installed");
  await page.getByRole("button", { name: "Back to skill" }).click();

  await page.getByRole("tab", { name: "Saved" }).click();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "impeccable pbakaus/impeccable", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Recommendations" }).click();
  await page.getByLabel("Category").selectOption("Planning");
  await expect(page.getByText("OpenSpec", { exact: true })).toBeVisible();
  await expect(page.getByText("Plannotator", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Open documentation" }).click();
  expect(await page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string; payload?: { url: string } }> }).traffic
    .some(({ name, payload }) => name === "openExternal" && payload?.url === "https://openspec.dev/docs/installation"))).toBe(true);

  await page.getByRole("tab", { name: "Discover" }).click();
  await page.setViewportSize({ width: 720, height: 724 });
  await page.getByRole("button", { name: "Choose theme" }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /impeccable.*installs/ }).click();
  await expect(page.getByRole("button", { name: "Back to results" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeVisible();
  if (process.env.SKILLS_WEBVIEW_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.SKILLS_WEBVIEW_SCREENSHOTS, "dark-narrow.png") });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720);
  expect(errors).toEqual([]);
  console.log("Verified browser theme persistence, keyboard tabs, file inspection, install, favorites, recommendations, and narrow layout.");
} finally {
  await browser.close();
  server.stop(true);
}
