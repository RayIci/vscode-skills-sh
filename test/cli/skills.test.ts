import { afterEach, beforeEach, expect, test } from "bun:test";
import { access, appendFile, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { createSkillsRunner } from "../../src/host/cli/runner";
import { createSkillsCli, parseCheckOutput, parseInventory, parseRepositoryListing } from "../../src/host/cli/skills";
import { readTrackingFile } from "../../src/host/cli/locks";
import { createSkillRepositoryFixture } from "../fixtures/skills-1.9.1/repository";

const globalScope = { kind: "global" } as const;
const extensionPath = resolve(import.meta.dir, "../..");
const nodePath = process.env.SKILLS_TEST_NODE_PATH;
let fixture: Awaited<ReturnType<typeof createSkillRepositoryFixture>>;
let workspaceScope: { kind: "workspace"; folderUri: string };
let otherScope: typeof workspaceScope;

beforeEach(async () => {
  fixture = await createSkillRepositoryFixture();
  workspaceScope = { kind: "workspace", folderUri: pathToFileURL(fixture.workspace).href };
  otherScope = { kind: "workspace", folderUri: pathToFileURL(fixture.otherWorkspace).href };
});

afterEach(async () => {
  await fixture?.dispose();
});

function adapter(env = fixture.env) {
  const runner = createSkillsRunner({ extensionPath, nodePath, env });
  return createSkillsCli({
    runner,
    resolveWorkspace(folderUri) {
      if (folderUri === workspaceScope.folderUri) return fixture.workspace;
      if (folderUri === otherScope.folderUri) return fixture.otherWorkspace;
      throw new Error("Workspace is unavailable");
    },
  });
}

test("enumerates exact skill selectors and rendered plugin titles without writing either lockfile", async () => {
  const cli = adapter();
  const result = await cli.listRepository(fixture.source, { cwd: fixture.workspace });
  expect(result.skills).toEqual([
    { name: "companion", description: "Test skill for the Skills CLI", pluginName: "Example Plugin" },
    { name: "cli-fixture", description: "Test skill for the Skills CLI" },
  ]);
  expect(result.plugins).toEqual([{ name: "Example Plugin", description: "" }]);
  await expect(access(join(fixture.workspace, "skills-lock.json"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(access(join(fixture.profile, ".agents/.skill-lock.json"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("parses the Windows CLI listing from a non-interactive extension host", () => {
  const listing = [
    "|",
    "\x1b[32mo\x1b[0m  Available Skills",
    "Example Plugin",
    "|",
    "|    companion",
    "|      Explore Unicode characters like │ and ◇",
    "",
    "General",
    "|",
    "|    cli-fixture",
    "|      Test skill for the Skills CLI",
    "|",
    "—  Use --skill <name> to install specific skills",
  ].join("\r\n");
  expect(parseRepositoryListing(listing)).toEqual({
    skills: [
      { name: "companion", description: "Explore Unicode characters like │ and ◇", pluginName: "Example Plugin" },
      { name: "cli-fixture", description: "Test skill for the Skills CLI" },
    ],
    plugins: [{ name: "Example Plugin", description: "" }],
  });
});

test.each(["empty", "invalid"] as const)("returns an empty listing for a repository with %s skills", async (contents) => {
  const empty = await createSkillRepositoryFixture(contents);
  try {
    expect(await adapter(empty.env).listRepository(empty.source, { cwd: empty.workspace })).toEqual({ skills: [], plugins: [] });
  } finally {
    await empty.dispose();
  }
});

test("installs through the bundled CLI and handles installed and skipped JSON independently from progress", async () => {
  const cli = adapter();
  const result = await cli.add({
    source: fixture.source,
    skillNames: ["cli-fixture", "missing-skill"],
    agentIds: ["codex"],
    scope: workspaceScope,
  });
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("Installation Summary");
  expect(result.outcomes).toMatchObject([
    { name: "cli-fixture", status: "installed", scope: workspaceScope, agents: ["Codex"] },
    { name: "missing-skill", status: "skipped", scope: workspaceScope, reason: expect.any(String) },
  ]);
  expect(await cli.listInstalled(workspaceScope)).toMatchObject([{
    name: "cli-fixture",
    path: join(fixture.workspace, ".agents", "skills", "cli-fixture"),
    scope: workspaceScope,
    status: "tracked",
    agents: [],
    agentIds: [],
    lockEntry: { skillPath: "skills/cli-fixture/SKILL.md", commit: fixture.commit },
  }]);
  expect(await cli.listInstalled(otherScope)).toEqual([]);
  expect(await cli.listInstalled(globalScope)).toEqual([]);
});

test("checks and updates only the selected scope while both copies have real lock entries", async () => {
  const cli = adapter();
  for (const scope of [globalScope, workspaceScope]) {
    await cli.add({ source: fixture.source, skillNames: ["cli-fixture"], agentIds: ["codex"], scope });
  }
  expect(await cli.check(workspaceScope)).toMatchObject({
    status: "current", entries: [{ name: "cli-fixture", status: "current" }],
  });
  const newCommit = await fixture.publishUpdate();
  for (const scope of [workspaceScope, globalScope]) {
    expect(await cli.check(scope)).toMatchObject({
      status: "updates", entries: [{ name: "cli-fixture", status: "update" }],
    });
  }
  expect((await cli.update(workspaceScope, "cli-fixture")).exitCode).toBe(0);
  const updated = await cli.readTracking(workspaceScope);
  const unchanged = await cli.readTracking(globalScope);
  expect(updated.entries["cli-fixture"]?.commit).toBe(newCommit);
  expect(unchanged.entries["cli-fixture"]?.commit).toBe(fixture.commit);
  expect(await readFile(join(fixture.workspace, ".agents/skills/cli-fixture/SKILL.md"), "utf8")).toContain("Revision 2");
  expect(await readFile(join(fixture.profile, ".agents/skills/cli-fixture/SKILL.md"), "utf8")).toContain("Revision 1");
  expect((await cli.update(globalScope, "cli-fixture")).exitCode).toBe(0);
  expect((await cli.readTracking(globalScope)).entries["cli-fixture"]?.commit).toBe(newCommit);
  expect((await cli.remove(globalScope, "cli-fixture")).exitCode).toBe(0);
  expect(await cli.listInstalled(globalScope)).toEqual([]);
  expect((await cli.remove(globalScope, "cli-fixture")).exitCode).toBe(0);
  expect(await cli.listInstalled(workspaceScope)).toMatchObject([{ name: "cli-fixture" }]);
  expect((await cli.remove(workspaceScope, "cli-fixture")).exitCode).toBe(0);
  expect(await cli.listInstalled(workspaceScope)).toEqual([]);
}, 20_000);

test("reports a missing tracked skill separately from an update or untracked skill", async () => {
  const cli = adapter();
  await cli.add({
    source: fixture.source, skillNames: ["cli-fixture", "companion"], agentIds: ["codex"], scope: workspaceScope,
  });
  const skillsDir = join(fixture.workspace, ".agents/skills");
  await rm(join(skillsDir, "companion"), { recursive: true });
  await appendFile(join(skillsDir, "cli-fixture/SKILL.md"), "# Local changes\n");
  await mkdir(join(skillsDir, "handwritten"));
  await writeFile(join(skillsDir, "handwritten/SKILL.md"), "---\nname: handwritten\ndescription: Local skill\n---\n");
  const check = await cli.check(workspaceScope);
  expect(check.status).toBe("updates");
  expect(check.entries.find(({ name }) => name === "cli-fixture")?.status).toBe("modified");
  expect(check.entries.find(({ name }) => name === "companion")).toMatchObject({ status: "missing", updateAvailable: true });
  expect(check.entries.find(({ name }) => name === "handwritten")?.status).toBe("untracked");
});

test("recognizes effective agent paths in each scope", async () => {
  const agents = await adapter().getSupportedAgents();
  expect(agents).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: "github-copilot",
      projectPath: ".agents/skills",
      globalPath: join(fixture.profile, ".agents", "skills"),
      declaredGlobalPath: join(fixture.profile, ".copilot", "skills"),
      sharesProjectDirectory: true,
      sharesGlobalDirectory: true,
    }),
    expect.objectContaining({
      id: "antigravity",
      globalPath: join(fixture.profile, ".gemini", "config", "skills"),
      sharesProjectDirectory: true,
      sharesGlobalDirectory: false,
    }),
  ]));
});

test("reads fresh Codex detection for a live removal review", async () => {
  const cli = adapter();
  expect(await cli.getDetectedAgents(workspaceScope)).not.toContain("codex");
  await mkdir(join(fixture.profile, ".codex"));
  expect(await cli.getDetectedAgents(workspaceScope)).toContain("codex");
});

test("reads version 1 project locks and preserves malformed entry identity", async () => {
  const path = join(fixture.workspace, "skills-lock.json");
  const content = JSON.stringify({
    version: 1,
    skills: {
      legacy: { source: fixture.source, sourceType: "git", computedHash: "legacy-hash" },
      malformed: { source: false },
    },
  });
  await writeFile(path, content);
  const tracking = await readTrackingFile(path, workspaceScope);
  expect(tracking).toMatchObject({
    status: "unavailable",
    version: 1,
    invalidEntries: ["malformed"],
    entries: { legacy: { source: fixture.source, sourceType: "git", hash: "legacy-hash" } },
  });
  expect(await readFile(path, "utf8")).toBe(content);
});

test("reads default and XDG global lock paths and supports v2 project locks", async () => {
  const ordinary = adapter();
  expect(await ordinary.trackingPath(globalScope)).toBe(join(fixture.profile, ".agents/.skill-lock.json"));
  expect(await ordinary.readTracking(workspaceScope)).toMatchObject({ status: "missing", entries: {} });
  const stateHome = join(fixture.profile, "state");
  const cli = adapter({ ...fixture.env, XDG_STATE_HOME: stateHome });
  for (const scope of [workspaceScope, globalScope]) {
    expect((await cli.add({ source: fixture.source, skillNames: ["cli-fixture"], agentIds: ["codex"], scope })).exitCode).toBe(0);
  }
  expect(await cli.readTracking(globalScope)).toMatchObject({
    status: "available", version: 3, path: join(stateHome, "skills/.skill-lock.json"),
    entries: { "cli-fixture": { commit: fixture.commit, hash: expect.any(String) } },
  });
  expect(await ordinary.readTracking(globalScope)).toMatchObject({ status: "missing" });
  expect(await cli.readTracking(workspaceScope)).toMatchObject({
    status: "available", version: 2,
    entries: { "cli-fixture": { commit: fixture.commit, hash: expect.any(String) } },
  });
});

test("keeps the CLI reason when malformed tracking stops an install before it writes files", async () => {
  const cli = adapter();
  const lock = join(fixture.workspace, "skills-lock.json");
  await writeFile(lock, "not JSON");
  const result = await cli.add({
    source: fixture.source, skillNames: ["cli-fixture"], agentIds: ["codex"], scope: workspaceScope,
  });
  expect(result.outcomes).toMatchObject([{
    name: "cli-fixture", status: "failed", reason: expect.stringContaining("is not valid JSON"),
  }]);
  await expect(access(join(fixture.workspace, ".agents/skills/cli-fixture/SKILL.md"))).rejects.toMatchObject({ code: "ENOENT" });
  expect(await cli.readTracking(workspaceScope)).toMatchObject({ status: "unavailable" });
  expect(await readFile(lock, "utf8")).toBe("not JSON");
});

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("reports present skill files when a readable lock cannot be written", async () => {
  const cli = adapter();
  const lock = join(fixture.workspace, "skills-lock.json");
  const existingLock = JSON.stringify({ version: 2, skills: {} });
  await writeFile(lock, existingLock);
  await chmod(lock, 0o444);
  const result = await cli.add({
    source: fixture.source, skillNames: ["cli-fixture"], agentIds: ["codex"], scope: workspaceScope,
  });
  expect(result.outcomes).toMatchObject([{ name: "cli-fixture", status: "tracking-failed" }]);
  expect(await cli.listInstalled(workspaceScope)).toMatchObject([{ name: "cli-fixture", status: "untracked" }]);
  expect(await readFile(lock, "utf8")).toBe(existingLock);
});

test("rejects malformed or incomplete inventory instead of treating it as empty", () => {
  expect(() => parseInventory("[", workspaceScope, [])).toThrow(/inventory/i);
  expect(() => parseInventory('[{"name":"cli-fixture"}]', workspaceScope, [])).toThrow(/inventory/i);
  expect(() => parseInventory(
    '[{"name":"a","scope":"global","agents":[],"status":"tracked","path":"/other","source":null,"sourceUrl":null,"sourceType":null,"renamedFrom":null}]',
    workspaceScope, [],
  )).toThrow(/inventory/i);
});

test("handles ANSI decoration and distinguishes a failed check from an empty check", () => {
  expect(parseCheckOutput({ exitCode: 0, stdout: "\u001b[1G✓ All global skills are up to date", stderr: "" }, []).status).toBe("current");
  expect(parseCheckOutput({
    exitCode: 0, stdout: "✗ Failed to check skills from fixture\n✓ All global skills are up to date", stderr: "",
  }, []).status).toBe("unavailable");
  expect(parseCheckOutput({ exitCode: 1, stdout: "unexpected output", stderr: "" }, []).status).toBe("unavailable");
  expect(() => parseRepositoryListing("◇  Available Skills\n│    truncated")).toThrow(/listing/i);
});

test("validates exact names and agent selectors before building commands", async () => {
  const cli = adapter();
  await expect(cli.add({
    source: fixture.source, skillNames: ["*"], agentIds: ["codex"], scope: workspaceScope,
  })).rejects.toThrow(/skill name/i);
  await expect(cli.add({
    source: fixture.source, skillNames: ["cli-fixture"], agentIds: ["all"], scope: workspaceScope,
  })).rejects.toThrow(/agent/i);
  await expect(cli.add({
    source: fixture.source + "@companion", skillNames: ["cli-fixture"], agentIds: ["codex"], scope: workspaceScope,
  })).rejects.toThrow(/source/i);
  await expect(cli.remove(workspaceScope, "*")).rejects.toThrow(/skill name/i);
});

test("rejects a pre-aborted invocation before attempting to start Node", async () => {
  const cli = createSkillsRunner({ extensionPath, nodePath: join(fixture.root, "unavailable") });
  const controller = new AbortController();
  controller.abort();
  await expect(cli.runSkills(["--version"], { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
});

test("awaits exit of an active child before reporting cancellation", async () => {
  const cliPath = join(fixture.root, "test CLI.mjs");
  const marker = join(fixture.root, "child pid");
  await writeFile(cliPath, [
    'import { writeFile } from "node:fs/promises";',
    'if (process.argv[2] === "--version") console.log("1.9.1");',
    'else {',
    '  await writeFile(process.argv[2], String(process.pid));',
    '  await new Promise((resolve) => setTimeout(resolve, 2_000));',
    '}',
  ].join("\n"));
  const cli = createSkillsRunner({ cliPath, nodePath, env: fixture.env });
  const controller = new AbortController();
  await cli.preflight();
  const result = cli.runSkills([marker], { signal: controller.signal });
  let pid = 0;
  for (let attempt = 0; attempt < 100; attempt++) {
    pid = Number(await readFile(marker, "utf8").catch(() => ""));
    if (pid > 0) break;
    await delay(10);
  }
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(pid).toBeGreaterThan(0);
  expect(() => process.kill(pid, 0)).toThrow();
});
