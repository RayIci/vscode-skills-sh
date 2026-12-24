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
  await page.clock.install();
  page.setDefaultTimeout(5_000);
  const errors: string[] = [];
  const capture = async (name: string) => {
    if (process.env.SKILLS_WEBVIEW_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.SKILLS_WEBVIEW_SCREENSHOTS, name + ".png"), animations: "disabled" });
    }
  };
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((entries) => {
    const folder = { name: "fixture", uri: "file:///fixture", displayPath: "/fixture" };
    const entry = {
      id: "pbakaus/impeccable/impeccable", source: "pbakaus/impeccable",
      name: "impeccable", skillName: "impeccable", installs: 8400, url: "https://skills.sh/pbakaus/impeccable/impeccable",
    };
    type FixtureScope = { kind: "global" } | { kind: "workspace"; folderUri: string };
    const scope: FixtureScope = { kind: "workspace", folderUri: folder.uri };
    const skill = { source: "https://github.com/pbakaus/impeccable.git", sourceId: entry.source, name: entry.name };
    const codex = { id: "codex", displayName: "Codex", path: ".agents/skills", sharedWith: ["universal"] };
    const installed = {
      name: entry.name, source: entry.source, sourceId: entry.source, sourceUrl: null, sourceType: "github", scope,
      path: "/fixture/.agents/skills/impeccable", status: "tracked", agents: ["Codex"], agentIds: ["codex"],
    };
    let state = JSON.parse(sessionStorage.getItem("view") ?? "null");
    let theme = sessionStorage.getItem("theme") ?? "vscode";
    let favorites: unknown[] = [];
    let collections: { id: string; name: string; entries: unknown[] }[] = [];
    const completedReads: string[] = [];
    const exampleRows = [
      ["brainstorming", "obra/superpowers", 24100],
      ["animate", "EmilKowalski/Skills", 5100],
      ["systematic-debugging", "obra/superpowers", 12600],
      ["design-taste-frontend", "Leonxlnx/taste-skill", 31500],
    ].map(([name, source, installs]) => ({
      id: source + "/" + name, source, name, skillName: name, installs, url: "https://skills.sh/" + source + "/" + name,
    }));
    const traffic: unknown[] = [];
    const transitions: string[] = [];
    document.addEventListener("transitionrun", (event) => {
      if (!(event.target instanceof HTMLElement)) return;
      if (event.target.matches(".route-enter, [data-slot=tab-indicator]")) {
        transitions.push(`${event.target.dataset.slot ?? "route"}:${event.propertyName}`);
      }
    });
    const inventoryFixture = { workspace: "same", global: "none", extra: false, delayRepositoryStars: false };
    const added: (Omit<typeof installed, "scope"> & { scope: FixtureScope })[] = [];
    let reviewed: { skills: (typeof skill)[]; scope: FixtureScope } = { skills: [skill], scope };
    let failAnimate = true;
    const metadataAttempts = new Map<string, number>();
    let searchFailed = false;
    let featuredListingFailed = false;
    const recommendationRefresh = { hold: false, complete: undefined as (() => void) | undefined };
    Object.assign(window, {
      traffic, completedReads, inventoryFixture, transitions, recommendationRefresh,
      receiveSyncedCollection: () => { collections = [...collections, { id: "synced", name: "Personal from sync", entries: [] }]; },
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
            case "search": {
              if (message.payload?.query === "empty-catalog-fixture") return result({ status: "ok", skills: [] });
              if (message.payload?.query === "retry-catalog-fixture" && !searchFailed) {
                searchFailed = true;
                return result({ status: "unavailable", reason: "network" });
              }
              if (message.payload?.query === "batch-brainstorming" || message.payload?.query === "batch-animate") {
                const name = String(message.payload.query).slice("batch-".length);
                return result({ status: "ok", skills: exampleRows.filter((item) => item.name === name) });
              }
              const manyRepositories = message.payload?.query === "many-skills-fixture";
              const extraCount = message.payload?.query === "interface" ? 6
                : manyRepositories ? 30 : 0;
              const extra = Array.from({ length: extraCount }, (_, index) => ({
                ...entry, id: entry.id + index, name: `fixture-skill-${index}`, skillName: `fixture-skill-${index}`,
                source: manyRepositories ? `fixture/repository-${index}` : entry.source,
              }));
              const value = { status: "ok", skills: [entry, ...exampleRows, ...extra] };
              if (["design", "pending-catalog-fixture"].includes(String(message.payload?.query))) {
                return setTimeout(() => result(value), 450);
              }
              return result(value);
            }
            case "repository": {
              const source = message.payload?.source;
              const featured = typeof source === "string" ? source.replace(/^https:\/\/github\.com\//, "") : undefined;
              if (featured === "fixture/featured" && !featuredListingFailed) {
                featuredListingFailed = true;
                return send({ type: "result", id: message.id, ok: false, error: "Fixture repository unavailable." });
              }
              if (featured === "fixture/featured" || featured === "fixture/empty" || featured === "fixture/large"
                || featured === "fixture/conflicts") {
                const names = featured === "fixture/featured" ? ["alpha", "beta"]
                  : featured === "fixture/conflicts" ? ["Widget", "widget", "dash-name", "dash name"]
                  : featured === "fixture/large" ? Array.from({ length: 51 }, (_, index) => `extra-${index + 1}`) : [];
                const repository = { source: `https://github.com/${featured}.git`, sourceId: featured };
                return result({ repository, skills: names.map((name) => ({ ref: { ...repository, name } })) });
              }
              const many = message.payload?.source === "fixture/many-skills";
              return setTimeout(() => result({
                repository: { sourceId: entry.source, source: skill.source }, repositoryUrl: "https://github.com/pbakaus/impeccable",
                skills: Array.from({ length: many ? 30 : 1 }, (_, index) => ({
                  ref: many ? { ...skill, name: `repository-skill-${index}` } : skill,
                  summary: "Design and refine product interfaces.",
                })),
              }), 200);
            }
            case "metadata": {
              const source = message.payload?.sourceOnly;
              if (source === entry.source && inventoryFixture.delayRepositoryStars) {
                inventoryFixture.delayRepositoryStars = false;
                return result(null);
              }
              if (source === "obra/superpowers") {
                const attempts = metadataAttempts.get(source) ?? 0;
                metadataAttempts.set(source, attempts + 1);
                return result(attempts === 0 ? null : 0);
              }
              return result(source ? 6200 : {
                visibility: "public", stars: 6200, audits: [{ provider: "socket", risk: "low", url: entry.url }], catalogUrl: entry.url,
              });
            }
            case "preview": return result({
              id: "snapshot", revision: "12345678901234567890", skillPath: "skills/impeccable/SKILL.md", summary: "Design and refine product interfaces.",
              files: [
                { path: "SKILL.md", kind: "file" }, { path: "reference/operate.md", kind: "file" },
                { path: "reference/craft-floor.md", kind: "file" },
              ],
              document: { kind: "text", text: "# Impeccable\n\n" + "Example guidance.\n".repeat(60) },
            });
            case "previewFile": {
              const path = String(message.payload?.path);
              return setTimeout(() => {
                completedReads.push(path);
                result({ kind: "text", text: path.endsWith("operate.md") ? "Guide for editor interfaces." : "Craft guide contents." });
              }, path.endsWith("operate.md") ? 160 : 0);
            }
            case "inventoryFiles": return setTimeout(() => result([
              { path: "SKILL.md", kind: "file" }, { path: "reference/operate.md", kind: "file" },
            ]), 150);
            case "readInstalled": return setTimeout(() => result({
              kind: "text",
              summary: "Design and refine product interfaces.",
              text: message.payload?.path === "SKILL.md"
                ? (message.payload.scope as { kind: string }).kind === "global" ? "Global skill instructions." : "Workspace skill instructions."
                : "Installed guide contents.",
            }), 100);
            case "agents": return setTimeout(() => result([
              codex, { id: "claude-code", displayName: "Claude Code", path: ".claude/skills", sharedWith: [] },
            ]), 95);
            case "reviewInstall": {
              reviewed = message.payload as typeof reviewed;
              return result({ id: "install-token", ...reviewed, agentIds: [codex.id], targets: [codex], conflicts: [],
                commands: reviewed.skills.map((ref) => `npx skills add ${ref.sourceId} --skill ${ref.name}`) });
            }
            case "install": return result(reviewed.skills.map((ref) => {
              if (ref.name === "animate" && failAnimate) {
                failAnimate = false;
                return { name: ref.name, status: "failed", scope: reviewed.scope, reason: "Fixture install failed." };
              }
              if (ref.name === entry.name) {
                if (reviewed.scope.kind === "global") inventoryFixture.global = "both";
                else inventoryFixture.workspace = "same";
              } else added.push({ ...installed, name: ref.name, source: ref.sourceId, sourceId: ref.sourceId.toLowerCase(), scope: reviewed.scope });
              return { name: ref.name, status: "installed", scope: reviewed.scope };
            }));
            case "inventory": return (message.payload?.scope as { kind: string })?.kind === "global"
              ? result(inventoryFixture.global === "none" ? [] : [{
                ...installed,
                source: inventoryFixture.global === "different" ? "another/repository" : entry.source,
                sourceId: inventoryFixture.global === "different" ? "another/repository" : entry.source,
                scope: { kind: "global" },
                path: "/global/.agents/skills/impeccable",
              }]) : result([
                { ...installed, source: inventoryFixture.workspace === "same" ? entry.source : "another/repository",
                  sourceId: inventoryFixture.workspace === "same" ? entry.source : "another/repository" },
                ...added,
                ...(inventoryFixture.extra ? Array.from({ length: 18 }, (_, index) => ({
                ...installed, name: `late-skill-${index}`, source: `fixture-owner/repo-${index}`,
              })) : [])]);
            case "check": return result((message.payload?.scope as { kind: string })?.kind === "workspace"
              ? { status: "updates", entries: [{ name: entry.name, status: "update" }] } : { status: "current", entries: [] });
            case "reviewUpdate": return result({
              id: "update-token", scope, install: installed,
              comparison: { status: "unavailable", reason: "Fixture comparison is unavailable." },
            });
            case "inventoryMetrics": return result({ installs: 8400, stars: message.payload?.name === "late-skill-16" ? 45600 : 6200 });
            case "previewCollection": return result({
              items: [{ id: "fixture-collection-skill", skill }], unresolved: [], collisions: [],
            });
            case "readSaved": return setTimeout(() => result({ version: 1, favorites, repositories: [], collections }), 100);
            case "save": {
              if (message.payload?.type === "favorite.add") favorites = [skill];
              if (message.payload?.type === "favorite.remove") favorites = [];
              if (message.payload?.type === "collection.create") {
                collections = [...collections, { id: `collection-${collections.length + 1}`, name: String(message.payload.name), entries: message.payload.entries as unknown[] }];
              }
              if (message.payload?.type === "collection.entry.add") {
                collections = collections.map((collection) => collection.id === message.payload?.id
                  ? { ...collection, entries: [...collection.entries, message.payload.entry] }
                  : collection);
              }
              if (message.payload?.type === "collection.rename") {
                collections = collections.map((collection) => collection.id === message.payload?.id
                  ? { ...collection, name: String(message.payload.name), entries: message.payload.entries as unknown[] } : collection);
              }
              return result({ version: 1, favorites, repositories: [], collections });
            }
            case "recommendations": {
              const section = {
                id: "featured", kind: "repositories", title: "Skill repositories",
                entries: [["featured", "Featured repository"], ["empty", "Empty repository"],
                  ["large", "Large repository"], ["conflicts", "Conflicting repository"]]
                  .map(([id, title]) => ({ id, kind: "repository", title, repository: `fixture/${id}`, description: "Test repository." })),
              };
              if (message.payload?.refresh && recommendationRefresh.hold) {
                recommendationRefresh.complete = () => result({
                  bundled: entries,
                  sections: [{ ...section, entries: section.entries.filter(({ id }) => id !== "featured") }],
                });
                return;
              }
              return setTimeout(() => result({ bundled: entries, sections: [section] }), 145);
            }
            default: return result(true);
          }
        },
      }),
    });
  }, recommendations);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(server.url.href);
  await expect(page.getByRole("heading", { name: "Skills Manager", exact: true })).toBeVisible();
  const catalogSkeleton = page.locator(".discover-loading [data-slot=skeleton]").first();
  await expect(catalogSkeleton).toBeVisible();
  const catalogLoadingGroup = page.locator(".discover-loading .loading-layout");
  await expect(catalogLoadingGroup).toHaveCSS("animation-name", "none");
  const themeTrigger = page.getByRole("button", { name: "Choose theme" });
  await themeTrigger.click();
  await expect(page.getByRole("menu")).toHaveCSS("transition-duration", "0s");
  await page.keyboard.press("Escape");
  await expect(themeTrigger).toBeFocused();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    document.body.style.setProperty("--vscode-editor-background", "#212223");
    document.body.style.setProperty("--vscode-editorGroupHeader-tabsBackground", "#212223");
  });
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search Skills.sh" }).fill("pending-catalog-fixture");
  await expect(catalogLoadingGroup).not.toHaveCSS("animation-name", "none");
  await expect(catalogSkeleton).not.toHaveCSS("background-color", "rgb(33, 34, 35)");
  await expect(page.locator(".discover-grid [data-placeholder=summary]")).toBeVisible();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeHidden();
  await capture("catalog-loading-vscode");
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search Skills.sh" }).fill("");
  await page.getByRole("tab", { name: "Saved" }).click();
  const observedTransitions = () => page.evaluate(() => (window as unknown as { transitions: string[] }).transitions);
  await expect.poll(observedTransitions).toContain("tab-indicator:transform");
  const activeIndicator = page.locator("[data-slot=tab-indicator]");
  await expect(activeIndicator).toHaveCSS("transition-property", "transform");
  await expect.poll(async () => {
    const bar = await activeIndicator.boundingBox();
    const tab = await page.getByRole("tab", { name: "Saved", exact: true }).boundingBox();
    return bar && tab ? Math.abs(bar.width - tab.width) + Math.abs(bar.x - tab.x) : Infinity;
  }).toBeLessThan(1);
  await page.getByRole("button", { name: "Add repository", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to Saved", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Saved" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Discover skills", exact: true }).click();
  const catalogAddRepository = page.getByRole("button", { name: "Add repository", exact: true });
  await catalogAddRepository.click();
  await page.getByRole("button", { name: "Back to search", exact: true }).click();
  await expect(catalogAddRepository).toBeFocused();
  await page.getByRole("button", { name: "Back to Saved", exact: true }).click();
  await expect(page.getByRole("button", { name: "Discover skills", exact: true })).toBeFocused();
  await page.getByRole("tab", { name: "Discover" }).click();
  await expect(page.getByRole("tab", { name: "Discover" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Workspace · 1 update" })).toBeVisible();
  await expect(page.getByText("Design and refine product interfaces.", { exact: true })).toBeVisible();
  await expect(page.getByText("8.4K installs").first()).toBeVisible();
  await expect(page.getByText("6.2K GitHub stars").first()).toBeVisible();
  await expect(page.getByRole("list", { name: "Skills", exact: true }).locator(".github-stars svg").first()).toBeVisible();
  const brainstormingRow = page.getByRole("button", { name: /^brainstorming.*installs/ });
  await expect(brainstormingRow).toContainText("GitHub stars unavailable");
  await page.clock.fastForward(61_000);
  await expect(brainstormingRow).toContainText("0 GitHub stars");

  await page.getByRole("button", { name: "Choose theme" }).click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("menu")).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1200);
  const searchBox = await page.getByRole("searchbox", { name: "Search Skills.sh" }).boundingBox();
  expect(searchBox?.width ?? 0).toBeGreaterThan(640);
  expect(searchBox?.width ?? Infinity).toBeLessThan(700);
  await capture("light-wide");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("tab", { name: "Discover" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Installed" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Installed" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Workspace · 1 update" })).toBeVisible();
  await page.getByRole("button", { name: "Refresh updates" }).click();
  await expect(page.getByLabel("Agent filter")).toBeVisible();
  await page.getByLabel("Agent filter").selectOption("claude-code");
  await expect(page.getByText("No installed skills for this agent")).toBeVisible();
  await page.getByRole("button", { name: "Workspace · 1 update" }).click();
  const inventory = page.getByRole("table", { name: "Installed skills" });
  await expect(inventory.getByRole("columnheader", { name: "GitHub stars" })).toBeVisible();
  await page.getByRole("button", { name: "Show all installed" }).click();
  await expect(inventory.getByRole("columnheader", { name: "Update", exact: true })).toBeVisible();
  await inventory.getByRole("button", { name: "Review update" }).click();
  await expect(page.getByRole("heading", { name: "Review update · impeccable" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Installed", exact: true }).click();
  await capture("installed-wide");
  const installedRow = inventory.getByRole("button", { name: /impeccable.*Codex/ });
  await installedRow.click();
  const installedBack = page.getByRole("button", { name: "Back to Installed", exact: true });
  const installedTitle = page.getByRole("heading", { name: "impeccable", exact: true });
  expect((await installedBack.boundingBox())?.y).toBeLessThan((await installedTitle.boundingBox())!.y);
  await expect(page.getByText("Installed · Workspace · fixture", { exact: true })).toBeVisible();
  const installGlobally = page.getByRole("button", { name: "Install globally", exact: true });
  await installGlobally.click();
  await expect(page.getByRole("dialog", { name: "Install impeccable globally", exact: true })).toBeVisible();
  await expect(page.getByText("Skills global lock", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await expect(installGlobally).toBeFocused();
  const installedFiles = page.getByRole("navigation", { name: "Skill files" });
  await expect(page.getByText("Workspace skill instructions.")).toBeVisible();
  await capture("installed-workspace-inspector");
  await installedFiles.getByRole("button", { name: "reference/operate.md", exact: true }).click();
  await expect(page.getByText("Installed guide contents.")).toBeVisible();
  await installGlobally.click();
  const globalDialog = page.getByRole("dialog", { name: "Install impeccable globally" });
  await globalDialog.getByRole("checkbox", { name: /Codex/ }).check();
  await globalDialog.getByRole("button", { name: "Confirm install" }).click();
  await expect(page.getByRole("dialog", { name: "Installed" })).toBeVisible();
  await expect(page.locator(".installed-inspector-status").getByText("Installed · Global", { exact: true })).toBeVisible();
  await page.getByRole("dialog", { name: "Installed" }).getByRole("button", { name: "Done" }).click();
  await expect(installedTitle).toBeFocused();
  await expect(page.getByRole("button", { name: "Installed · Global", exact: true })).toBeVisible();
  await expect(page.getByText("Installed guide contents.")).toBeVisible();
  await installedFiles.getByRole("button", { name: "Open reference/operate.md in VS Code" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string; payload?: { path?: string } }> }).traffic
    .some(({ name, payload }) => name === "openInstalled" && payload?.path === "reference/operate.md"))).toBe(true);
  await page.getByRole("button", { name: "View source skill" }).click();
  await expect(page.getByRole("tab", { name: "Discover" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Back to Installed" }).click();
  await expect(page.getByRole("button", { name: "View source skill" })).toBeFocused();
  await expect(page.getByText("Installed guide contents.")).toBeVisible();
  await installedBack.click();
  await expect(installedRow).toBeFocused();

  await page.getByRole("tab", { name: "Discover" }).click();
  await page.evaluate(() => { (window as unknown as { inventoryFixture: { global: string } }).inventoryFixture.global = "both"; });
  await page.getByRole("tab", { name: "Installed" }).click();
  await installedRow.click();
  await expect(page.getByRole("button", { name: "Installed · Global", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Installed · Global", exact: true }).click();
  await expect(page.getByText("Global skill instructions.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Install in workspace" })).toHaveCount(0);
  await page.setViewportSize({ width: 720, height: 740 });
  await capture("installed-both-narrow");
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.setViewportSize({ width: 1200, height: 728 });
  await installedBack.click();
  await expect(installedRow).toBeFocused();

  await page.getByRole("tab", { name: "Discover" }).click();
  await page.evaluate(() => {
    const fixture = (window as unknown as { inventoryFixture: { global: string; extra: boolean } }).inventoryFixture;
    fixture.global = "different";
    fixture.extra = true;
  });
  await page.getByRole("tab", { name: "Installed" }).click();
  const lateSkill = inventory.getByRole("row", { name: /late-skill-16/ });
  await lateSkill.scrollIntoViewIfNeeded();
  await expect(lateSkill.getByRole("cell", { name: "45.6K", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Global", exact: true }).click();
  await installedRow.click();
  await expect(page.getByText("Installed · Global", { exact: true })).toBeVisible();
  const installInWorkspace = page.getByRole("button", { name: "Install in workspace", exact: true });
  await installInWorkspace.click();
  await expect(page.getByRole("dialog", { name: "Install impeccable in workspace", exact: true })).toBeVisible();
  await expect(page.getByText("skills-lock.json", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(installInWorkspace).toBeFocused();
  await expect(page.getByRole("button", { name: /Installed · Workspace/ })).toHaveCount(0);
  await installedBack.click();
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  await page.evaluate(() => {
    (window as unknown as { inventoryFixture: { workspace: string } }).inventoryFixture.workspace = "different";
  });
  await page.getByRole("tab", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByLabel("Repository URL or shorthand").fill("pbakaus/impeccable");
  await page.getByRole("button", { name: "List skills", exact: true }).click();
  await expect(page.getByRole("button", { name: "Listing skills…" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByLabel("Repository URL or shorthand").fill("pbakaus/impeccable");
  await expect(page.getByRole("button", { name: "List skills", exact: true })).toBeEnabled();
  await page.evaluate(() => { (window as unknown as { inventoryFixture: { delayRepositoryStars: boolean } }).inventoryFixture.delayRepositoryStars = true; });
  await page.getByRole("button", { name: "List skills", exact: true }).click();
  await expect(page.getByRole("heading", { name: "pbakaus/impeccable" })).toBeVisible();
  const repositoryRows = page.getByRole("list", { name: "Repository skills" });
  await expect(repositoryRows).toContainText("GitHub stars unavailable");
  await page.clock.fastForward(61_000);
  await expect(repositoryRows).toContainText("6.2K GitHub stars");
  await expect(page.getByRole("button", { name: "Open repository", exact: true })).toBeVisible();
  await page.getByRole("list", { name: "Repository skills" }).getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Skill files" })).toBeVisible();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page.getByRole("list", { name: "Repository skills" }).getByRole("button", { name: "Open", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to search" }).click();

  const openSkill = page.getByRole("button", { name: "Open", exact: true });
  const results = page.getByRole("list", { name: "Skills", exact: true });
  const favoriteStar = results.getByRole("img", { name: "Favorite skill" });
  const catalogSearch = page.getByRole("searchbox", { name: "Search Skills.sh" });
  await catalogSearch.fill("interface");
  await expect(page.getByRole("heading", { name: "11 results" })).toBeVisible();
  await results.evaluate((list) => { list.scrollTo({ top: 140, behavior: "instant" }); });
  expect(await results.evaluate((list) => list.scrollTop), "the results can scroll before opening the skill").toBe(140);
  await expect(page.getByRole("button", { name: /Install skill|Review SKILL.md|View audit|Save skill|Add to collection/ })).toHaveCount(0);
  await page.evaluate(() => { (window as unknown as { transitions: string[] }).transitions.length = 0; });
  await openSkill.click();
  await expect.poll(observedTransitions).toContain("route:opacity");
  await expect(page.getByRole("searchbox", { name: "Search Skills.sh" })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Skill files" })).toBeVisible();
  await expect(page.getByText("Loading skill files…")).toHaveCount(0);
  await capture("skill-files");
  const documentPreview = page.locator(".review-document pre");
  await documentPreview.evaluate((preview) => preview.scrollTo({ top: preview.scrollHeight, behavior: "instant" }));
  expect(await documentPreview.evaluate((preview) => preview.scrollTop)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Review SKILL.md" }).click();
  await expect.poll(() => documentPreview.evaluate((preview) => preview.scrollTop)).toBe(0);
  await page.getByRole("button", { name: "reference/operate.md", exact: true }).click();
  await page.getByRole("button", { name: "reference/craft-floor.md", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { completedReads: string[] }).completedReads.includes("reference/operate.md"))).toBe(true);
  await expect(page.getByText("Craft guide contents.")).toBeVisible();
  await expect(page.getByText("Guide for editor interfaces.")).toHaveCount(0);
  await page.getByRole("button", { name: "Open reference/craft-floor.md in VS Code", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string; payload?: { path?: string } }> }).traffic
    .some(({ name, payload }) => name === "openPreviewFile" && payload?.path === "reference/craft-floor.md"))).toBe(true);
  await page.getByRole("button", { name: "Review SKILL.md" }).click();
  await expect(documentPreview).toContainText("# Impeccable");
  await page.getByRole("button", { name: "View audit" }).click();
  await expect(page.getByRole("heading", { name: "Security audit" })).toBeVisible();
  await expect(page.getByText("Socket", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to files" }).click();
  await page.getByRole("button", { name: "Save skill" }).click();
  const removeFavorite = page.getByRole("button", { name: "Remove from favorites" });
  await expect(removeFavorite.locator("svg")).toHaveAttribute("fill", "currentColor");
  await page.getByRole("button", { name: "View audit" }).click();
  await expect(page.getByText("Added to favorites.", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to files" }).click();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(openSkill).toBeFocused();
  await expect(catalogSearch).toHaveValue("interface");
  await expect.poll(() => results.evaluate((list) => list.scrollTop), {
    message: "Back to results restores the scroll position",
  }).toBe(140);
  await expect(favoriteStar.locator("svg")).toHaveAttribute("fill", "currentColor");
  await results.evaluate((list) => { list.scrollTop = 0; });
  await capture("favorite-results");
  await openSkill.click();
  await removeFavorite.click();
  await expect(page.getByRole("button", { name: "Save skill" })).toBeEnabled();
  await page.getByRole("button", { name: "View audit" }).click();
  await expect(page.getByText("Removed from favorites.", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to files" }).click();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(favoriteStar).toHaveCount(0);
  await openSkill.click();
  await page.getByRole("button", { name: "Save skill" }).click();
  await page.getByRole("button", { name: "Add to collection" }).click();
  await page.getByRole("button", { name: "Create collection" }).click();
  await page.getByRole("button", { name: "Back to collections" }).click();
  await page.getByRole("button", { name: "Create collection" }).click();
  await page.getByLabel("Collection name").fill("Frontend tools");
  await page.getByRole("button", { name: "Create collection" }).click();
  await expect(page.getByText("Added to Frontend tools.")).toBeVisible();
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(page.getByRole("radio", { name: /Frontend tools/ })).toBeDisabled();
  await capture("collection-picker");
  await page.getByRole("button", { name: "Back to skill", exact: true }).click();

  await page.getByRole("button", { name: "reference/craft-floor.md", exact: true }).click();
  await expect(documentPreview).toContainText("Craft guide contents.");
  const installSkill = page.getByRole("button", { name: "Install skill", exact: true });
  await installSkill.click();
  const singleDialog = page.getByRole("dialog", { name: "Install impeccable", exact: true });
  await expect(singleDialog).toBeVisible();
  await expect(documentPreview).toContainText("Craft guide contents.");
  await page.keyboard.press("Escape");
  await expect(installSkill).toBeFocused();
  await expect(documentPreview).toContainText("Craft guide contents.");
  await installSkill.click();
  await expect(singleDialog).toBeVisible();
  await page.getByRole("checkbox", { name: /Codex/ }).check();
  await capture("install-review");
  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByText(/Command copied/)).toBeVisible();
  await page.getByRole("button", { name: "Back to install" }).click();
  await page.getByRole("button", { name: "Confirm install" }).click();
  await expect(page.getByRole("list", { name: "Installation results" })).toContainText("Installed");
  await expect(page.locator(".discover .review-document")).toContainText("Workspace skill instructions.");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Discover" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Installed · Workspace · fixture", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(results.getByRole("button", { name: /^impeccable.*installs/ })).toContainText("Installed");
  await openSkill.click();
  await expect(documentPreview).toContainText("Workspace skill instructions.");
  await page.getByRole("button", { name: "Manage installation" }).click();
  await expect(page.getByRole("tab", { name: "Installed" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Installed", exact: true }).locator(".review-document")).toContainText("Workspace skill instructions.");
  await installedBack.click();
  await expect(page.getByRole("table", { name: "Installed skills" })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { inventoryFixture: { workspace: string } }).inventoryFixture.workspace = "different";
  });
  await page.getByRole("tab", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Back to results" }).click();

  await page.getByRole("tab", { name: "Saved" }).click();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: /impeccable.*pbakaus/ })).toBeVisible();
  await capture("saved-wide");
  await page.getByRole("button", { name: "Unfavorite" }).click();
  await expect(page.getByRole("button", { name: "Unfavorite" })).toHaveCount(0);
  const newCollection = page.getByRole("button", { name: "New collection" });
  await newCollection.click();
  const backToSaved = page.getByRole("button", { name: "Back to Saved", exact: true });
  expect((await backToSaved.boundingBox())?.y).toBeLessThan((await page.getByRole("heading", { name: "New collection" }).boundingBox())!.y);
  await backToSaved.click();
  await expect(newCollection).toBeFocused();
  await newCollection.click();
  await page.getByLabel("Collection name").fill("My work");
  await page.getByRole("button", { name: "Save collection" }).click();
  const collection = page.getByRole("button", { name: /My work/ });
  if (await collection.isVisible()) await collection.click();
  await expect(page.getByRole("heading", { name: "My work" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Install all" })).toBeDisabled();
  await page.getByRole("tab", { name: "Discover" }).click();
  await expect(favoriteStar).toHaveCount(0);
  await openSkill.click();
  await page.getByRole("button", { name: "Add to collection" }).click();
  await page.getByRole("radio", { name: /My work/ }).check();
  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(page.getByText("Added to My work.")).toBeVisible();
  await page.getByRole("button", { name: "Back to results" }).click();
  await page.getByRole("tab", { name: "Saved" }).click();
  const collectionSkill = page.getByRole("list", { name: "Collection entries" }).getByRole("button", { name: "Open impeccable" });
  await collectionSkill.click();
  await expect(page.getByRole("navigation", { name: "Skill files" })).toBeVisible();
  await page.getByRole("button", { name: "Back to Saved", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My work" })).toBeVisible();
  await expect(collectionSkill).toBeFocused();
  const installCollection = page.getByRole("button", { name: "Install all", exact: true });
  await installCollection.click();
  await expect(page.getByRole("dialog", { name: "Install collection" })).toContainText("impeccable");
  await page.keyboard.press("Escape");
  await expect(installCollection).toBeFocused();

  await page.getByRole("button", { name: "Back to Saved", exact: true }).click();
  const collections = page.getByRole("list", { name: "Collections" });
  await expect(collections.getByRole("button", { name: /My work/ })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { receiveSyncedCollection(): void }).receiveSyncedCollection();
    window.dispatchEvent(new Event("focus"));
  });
  await expect(collections.getByRole("button", { name: /Personal from sync/ })).toBeVisible();
  await expect(collections.getByRole("button", { name: /My work/ })).toBeVisible();

  await page.getByRole("tab", { name: "Recommendations" }).click();
  await page.getByRole("button", { name: "Planning", exact: true }).click();
  await expect(page.getByText("OpenSpec", { exact: true })).toBeVisible();
  await expect(page.getByText("Plannotator", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /OpenSpec.*Planning/ }).click();
  await expect(page.getByRole("heading", { name: "OpenSpec" })).toBeVisible();
  await page.getByRole("button", { name: "Open official documentation" }).click();
  expect(await page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string; payload?: { url: string } }> }).traffic
    .some(({ name, payload }) => name === "openExternal" && payload?.url === "https://openspec.dev/docs/installation"))).toBe(true);
  await page.getByRole("button", { name: "Back to Planning", exact: true }).click();
  await expect(page.getByRole("button", { name: /OpenSpec.*Planning/ })).toBeFocused();

  const featuredInstall = page.getByRole("button", { name: "Install Featured repository", exact: true });
  await featuredInstall.click();
  const repositoryPicker = page.getByRole("dialog", { name: "Install from fixture/featured", exact: true });
  await expect(repositoryPicker.getByRole("alert")).toContainText("Fixture repository unavailable.");
  expect(await page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string; payload?: { source: string } }> }).traffic
    .some(({ name, payload }) => name === "repository" && payload?.source === "https://github.com/fixture/featured"))).toBe(true);
  await repositoryPicker.getByRole("button", { name: "Retry" }).click();
  const alpha = repositoryPicker.getByRole("checkbox", { name: "alpha", exact: true });
  const beta = repositoryPicker.getByRole("checkbox", { name: "beta", exact: true });
  await expect(alpha).toBeChecked();
  await expect(beta).toBeChecked();
  await beta.uncheck();
  await repositoryPicker.getByRole("button", { name: "Continue" }).click();
  const normalReview = page.getByRole("dialog", { name: "Install alpha", exact: true });
  await expect(normalReview.getByRole("list", { name: "Skills to install" })).toContainText("alpha");
  await expect(normalReview.getByRole("list", { name: "Skills to install" })).not.toContainText("beta");
  await normalReview.getByRole("button", { name: "Back to skill selection" }).click();
  await expect(alpha).toBeChecked();
  await expect(beta).not.toBeChecked();
  await repositoryPicker.getByRole("button", { name: "Continue" }).click();
  await normalReview.getByRole("checkbox", { name: /Codex/ }).check();
  await normalReview.getByRole("button", { name: "Confirm install" }).click();
  await page.getByRole("dialog", { name: "Installed", exact: true }).getByRole("button", { name: "Done" }).click();
  const reviewedSkills = await page.evaluate(() => (window as unknown as {
    traffic: Array<{ name?: string; payload?: { skills?: unknown[] } }>;
  }).traffic.findLast(({ name }) => name === "reviewInstall")?.payload?.skills);
  expect(reviewedSkills).toEqual([{ name: "alpha", sourceId: "fixture/featured", source: "https://github.com/fixture/featured.git" }]);
  await expect(featuredInstall).toBeFocused();

  const emptyInstall = page.getByRole("button", { name: "Install Empty repository", exact: true });
  await emptyInstall.click();
  const emptyPicker = page.getByRole("dialog", { name: "Install from fixture/empty", exact: true });
  await expect(emptyPicker.getByText("No installable skills found")).toBeVisible();
  await expect(emptyPicker.getByRole("button", { name: "Continue" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(emptyInstall).toBeFocused();

  await page.getByRole("button", { name: "Install Conflicting repository", exact: true }).click();
  const conflictPicker = page.getByRole("dialog", { name: "Install from fixture/conflicts", exact: true });
  const continueConflicts = conflictPicker.getByRole("button", { name: "Continue" });
  await conflictPicker.getByRole("checkbox", { name: "dash name", exact: true }).uncheck();
  await conflictPicker.getByRole("checkbox", { name: "Widget", exact: true }).uncheck();
  await expect(continueConflicts).toBeDisabled();
  await conflictPicker.getByRole("checkbox", { name: "widget", exact: true }).uncheck();
  await expect(continueConflicts).toBeEnabled();
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 360, height: 640 });
  const largeInstall = page.getByRole("button", { name: "Install Large repository", exact: true });
  await largeInstall.click();
  const largePicker = page.getByRole("dialog", { name: "Install from fixture/large", exact: true });
  await expect(largePicker.getByRole("status")).toContainText("51 selected");
  await expect(largePicker.getByRole("checkbox", { name: "extra-51", exact: true })).toBeChecked();
  await expect(largePicker.getByRole("button", { name: "Continue" })).toBeDisabled();
  for (const [width, height] of [[900, 420], [720, 380]]) {
    await page.setViewportSize({ width, height });
    await expect(largePicker.getByRole("button", { name: "Continue" })).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize({ width: 360, height: 640 });
  await largePicker.getByRole("checkbox", { name: "extra-51", exact: true }).uncheck();
  await expect(largePicker.getByRole("button", { name: "Continue" })).toBeEnabled();
  await expect(largePicker.getByRole("button", { name: "Continue" })).toBeInViewport({ ratio: 1 });
  await capture("recommendations-repository-picker-narrow");
  await page.keyboard.press("Escape");
  await expect(largeInstall).toBeFocused();

  await page.evaluate(() => {
    (window as unknown as { recommendationRefresh: { hold: boolean } }).recommendationRefresh.hold = true;
  });
  await page.getByRole("tab", { name: "Discover" }).click();
  await page.getByRole("tab", { name: "Recommendations" }).click();
  await expect.poll(() => page.evaluate(() =>
    !!(window as unknown as { recommendationRefresh: { complete?: () => void } }).recommendationRefresh.complete)).toBe(true);
  await featuredInstall.focus();
  await page.evaluate(() => {
    (window as unknown as { recommendationRefresh: { complete(): void } }).recommendationRefresh.complete();
  });
  await expect(featuredInstall).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Recommendations", exact: true })).toBeFocused();

  await page.getByRole("tab", { name: "Discover" }).click();
  await page.setViewportSize({ width: 720, height: 724 });
  await page.getByRole("button", { name: "Choose theme" }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("menu")).toBeHidden();
  const impeccableResult = page.getByRole("button", { name: /^impeccable.*installs/ });
  await impeccableResult.click();
  await expect(page.getByRole("button", { name: "Back to results" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeHidden();
  await expect(page.getByRole("searchbox", { name: "Search Skills.sh" })).toBeHidden();
  await expect(openSkill).toBeVisible();
  await capture("dark-narrow-detail");
  await openSkill.click();
  await expect(page.getByRole("navigation", { name: "Skill files" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Install skill" })).toBeVisible();
  await capture("dark-narrow-skill");
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page.getByRole("list", { name: "Skills", exact: true })).toBeVisible();
  await expect(impeccableResult).toBeFocused();
  await capture("dark-narrow");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720);
  const title = await page.getByRole("heading", { name: "Skills Manager", exact: true }).boundingBox();
  expect(title?.height ?? Infinity).toBeLessThan(38);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await impeccableResult.click();
  await openSkill.click();
  await expect(page.getByRole("button", { name: "Install skill" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const updateChecks = () => page.evaluate(() => (window as unknown as { traffic: Array<{ name?: string }> }).traffic
    .filter((message) => message.name === "check").length);
  const before = await updateChecks();
  await page.clock.fastForward(16 * 60 * 1000);
  await expect.poll(updateChecks).toBeGreaterThanOrEqual(before + 2);
  await page.getByRole("button", { name: "Back to results", exact: true }).click();
  await catalogSearch.fill("empty-catalog-fixture");
  await expect(page.getByText("No skills match your search", { exact: true })).toBeVisible();
  await expect(catalogSkeleton).toHaveCount(0);
  await catalogSearch.fill("retry-catalog-fixture");
  await expect(page.getByText("Skills.sh search is unavailable", { exact: true })).toBeVisible();
  await expect(catalogSkeleton).toHaveCount(0);
  await page.getByRole("button", { name: "Retry search", exact: true }).click();
  await expect(results.getByRole("button", { name: /impeccable/ })).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 728 });
  await catalogSearch.fill("batch-brainstorming");
  await results.getByRole("checkbox", { name: "Select brainstorming for installation" }).check();
  await catalogSearch.fill("batch-animate");
  await results.getByRole("checkbox", { name: "Select animate for installation" }).check();
  await expect(results.getByRole("button", { name: /^brainstorming.*installs/ })).toHaveCount(0);
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Install selected", exact: true }).click();
  const batchDialog = page.getByRole("dialog", { name: "Install 2 skills" });
  await expect(batchDialog).toBeVisible();
  await expect(batchDialog.getByText("brainstorming", { exact: true })).toBeVisible();
  await expect(batchDialog.getByText("animate", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(batchDialog).toBeHidden();
  const installSelected = page.getByRole("button", { name: "Install selected", exact: true });
  await expect(installSelected).toBeFocused();
  await installSelected.click();
  await batchDialog.getByRole("checkbox", { name: /Codex/ }).check();
  await capture("batch-install-dialog");
  await batchDialog.getByRole("button", { name: "Confirm install" }).click();
  const batchResult = page.getByRole("dialog", { name: "Install results" });
  await expect(batchResult.getByRole("list", { name: "Installation results" })).toContainText("Fixture install failed.");
  await expect(batchResult.getByRole("listitem").filter({ hasText: "brainstorming" })).toContainText("Installed");
  await batchResult.getByRole("button", { name: "Retry failed" }).click();
  const retryDialog = page.getByRole("dialog", { name: "Install animate", exact: true });
  await expect(retryDialog.getByRole("list", { name: "Skills to install" })).toHaveText(/animate/);
  await expect(retryDialog.getByText("brainstorming", { exact: true })).toHaveCount(0);
  await retryDialog.getByRole("button", { name: "Confirm install" }).click();
  await expect(page.locator(".discover-summary")).toContainText("Installed");
  await page.getByRole("dialog", { name: "Installed" }).getByRole("button", { name: "Done", exact: true }).click();
  await expect(installSelected).toHaveCount(0);
  await expect(catalogSearch).toBeFocused();
  await expect(results.getByRole("button", { name: /^animate.*installs/ })).toContainText("Installed");
  await catalogSearch.fill("animate");
  await expect(results.getByRole("button", { name: /^brainstorming.*installs/ })).toContainText("Installed");
  await page.setViewportSize({ width: 360, height: 640 });
  await results.getByRole("checkbox", { name: "Select animate for installation" }).check();
  await installSelected.click();
  await expect(retryDialog).toBeVisible();
  await retryDialog.getByRole("checkbox", { name: /Codex/ }).check();
  await expect(retryDialog.getByRole("button", { name: "Confirm install" })).toBeInViewport();
  expect((await retryDialog.boundingBox())!.width).toBeLessThan(360);
  await capture("install-dialog-narrow");
  await page.keyboard.press("Escape");
  await expect(installSelected).toBeFocused();
  await page.getByRole("button", { name: "Clear selection", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 1300 });
  await catalogSearch.fill("many-skills-fixture");
  await expect(page.getByRole("heading", { name: "35 results" })).toBeVisible();
  await expect(results.getByText("Loading GitHub stars", { exact: true }).last()).toBeAttached();
  const documentScroll = await page.evaluate(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return window.scrollY;
  });
  expect(documentScroll, "pending stars in offscreen results do not extend the document").toBeLessThanOrEqual(1);
  await results.getByRole("checkbox", { name: "Select impeccable for installation" }).check();
  for (const [width, height] of [[1280, 1300], [1200, 520], [720, 380], [360, 420]]) {
    await page.setViewportSize({ width, height });
    await expect(installSelected, `Install selected fits in the ${width} × ${height} editor`).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Clear selection", exact: true })).toBeInViewport({ ratio: 1 });
    await expect(results).toBeInViewport({ ratio: 0.1 });
    const scroll = await results.evaluate((list) => {
      list.scrollTop = list.scrollHeight;
      return { list: list.scrollTop, page: document.documentElement.scrollHeight - window.innerHeight };
    });
    expect(scroll.list, "the results scroll within the editor").toBeGreaterThan(0);
    expect(scroll.page, "the page fits the editor height").toBeLessThanOrEqual(1);
    await expect(installSelected).toBeInViewport({ ratio: 1 });
    await capture(`discover-selection-${width}x${height}`);
  }
  await installSelected.click();
  await expect(singleDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(installSelected).toBeFocused();
  await page.getByRole("button", { name: "Clear selection", exact: true }).click();
  await page.getByRole("button", { name: "Add repository", exact: true }).click();
  await page.getByLabel("Repository URL or shorthand").fill("fixture/many-skills");
  await page.getByRole("button", { name: "List skills", exact: true }).click();
  await repositoryRows.getByRole("checkbox", { name: "Select repository-skill-0 for installation" }).check();
  await expect(installSelected).toBeInViewport({ ratio: 1 });
  const repositoryPreview = repositoryRows.getByRole("button", { name: "Open", exact: true }).nth(8);
  await repositoryPreview.scrollIntoViewIfNeeded();
  const repositoryScroll = await repositoryRows.evaluate((list) => list.scrollTop);
  expect(repositoryScroll).toBeGreaterThan(0);
  await repositoryPreview.click();
  await page.getByRole("button", { name: "Back to results", exact: true }).click();
  await expect(repositoryPreview).toBeFocused();
  await expect.poll(() => repositoryRows.evaluate((list) => list.scrollTop)).toBe(repositoryScroll);
  await expect(installSelected).toBeInViewport({ ratio: 1 });
  expect(errors).toEqual([]);
  console.log("Verified browser theme persistence, keyboard tabs, file inspection, install, favorites, recommendations, and narrow layout.");
} finally {
  await browser.close();
  server.stop(true);
}
