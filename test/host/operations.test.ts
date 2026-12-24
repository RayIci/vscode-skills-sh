import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { InstalledSkill, Scope } from "../../src/shared/contracts";
import type { Operations } from "../../src/host/operations";
import { createSkillsCli } from "../../src/host/cli/skills";
import { createSkillsRunner } from "../../src/host/cli/runner";
import { createSkillRepositoryFixture } from "../fixtures/skills-1.9.1/repository";

const roots: string[] = [];
const globalScope = { kind: "global" } as const;
const workspace = { kind: "workspace", folderUri: "file:///workspace" } as const;
const skill = { source: "owner/tools", sourceId: "owner/tools", name: "example" };
const ok = { exitCode: 0, stdout: "", stderr: "" };

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const { Operations } = await import("../../src/host/operations");
  const root = await mkdtemp(join(tmpdir(), "skills-operations-"));
  roots.push(root);
  const directories = { workspace: join(root, "project"), global: join(root, "home") };
  await Promise.all(Object.values(directories).map((path) => mkdir(path)));
  const rows = { workspace: new Map<string, InstalledSkill>(), global: new Map<string, InstalledSkill>() };
  const lock = { source: skill.source, sourceType: "github", commit: "old", hash: "hash" };
  const calls: { kind: string; scope: Scope; agentIds?: readonly string[] }[] = [];
  let trackInstalls = true;
  let keepRemoved = false;
  let listedNames = [skill.name];
  let workspaceAvailable = true;
  let detectedAgents = ["codex", "claude-code"];
  let reportTrackingFailure = false;
  async function put(scope: Scope, agentIds: string[], name = skill.name, tracked = true) {
    const path = join(directories[scope.kind], ".agents", "skills", name);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, "SKILL.md"), "version one");
    const row: InstalledSkill = {
      name, scope, path, agents: agentIds.slice(), agentIds, source: skill.source,
      sourceUrl: null, sourceType: "github", renamedFrom: null, status: tracked ? "tracked" : "untracked",
      ...(tracked ? { lockEntry: { ...lock } } : {}),
    };
    rows[scope.kind].set(name, row);
    return row;
  }
  const cli: ConstructorParameters<typeof Operations>[0]["cli"] = {
    resolveScope: async (scope) => {
      if (scope.kind === "workspace" && !workspaceAvailable) throw new Error("The workspace is no longer open.");
      return directories[scope.kind];
    },
    trackingPath: async (scope) => join(directories[scope.kind], "skills-lock.json"),
    listInstalled: async (scope) => [...rows[scope.kind].values()],
    readTracking: async (scope) => ({
      status: "available",
      path: join(directories[scope.kind], "skills-lock.json"),
      entries: Object.fromEntries([...rows[scope.kind]].flatMap(([name, row]) => row.lockEntry ? [[name, row.lockEntry]] : [])),
      invalidEntries: [],
    }),
    check: async (scope) => ({
      status: "updates",
      entries: [...rows[scope.kind]].map(([name]) => ({ name, status: "update" })),
    }),
    getSupportedAgents: async () => [
      { id: "codex", displayName: "Codex", projectPath: ".agents/skills", globalPath: join(directories.global, ".agents/skills"), sharesProjectDirectory: true, sharesGlobalDirectory: true },
      { id: "claude-code", displayName: "Claude Code", projectPath: ".claude/skills", globalPath: join(directories.global, ".claude/skills"), sharesProjectDirectory: false, sharesGlobalDirectory: false },
    ],
    getDetectedAgents: async () => detectedAgents,
    listRepository: async () => ({ skills: listedNames.map((name) => ({ name, description: "Example" })), plugins: [] }),
    add: async ({ scope, agentIds, skillNames }) => {
      calls.push({ kind: "install", scope, agentIds });
      const row = await put(scope, [...agentIds], skillNames[0], trackInstalls);
      return {
        ...ok,
        exitCode: reportTrackingFailure ? 1 : 0,
        outcomes: [{ name: row.name, scope, status: reportTrackingFailure ? "tracking-failed" : "installed", path: row.path!, agents: row.agents }],
      };
    },
    remove: async (scope, name, agentIds) => {
      calls.push({ kind: "remove", scope, agentIds });
      const row = rows[scope.kind].get(name);
      if (row && !keepRemoved) {
        if (agentIds) {
          rows[scope.kind].set(name, { ...row, agentIds: row.agentIds.filter((id) => !agentIds.includes(id)) });
        } else {
          rows[scope.kind].delete(name);
          await rm(row.path!, { recursive: true });
        }
      }
      return ok;
    },
    update: async (scope, name) => {
      calls.push({ kind: "update", scope });
      const row = rows[scope.kind].get(name)!;
      await writeFile(join(row.path!, "SKILL.md"), "version two");
      rows[scope.kind].set(name, { ...row, lockEntry: { ...lock, commit: "new" } });
      return ok;
    },
  };
  const options = { cli, lockDirectory: join(root, "mutex") };
  return {
    operations: new Operations(options),
    twin: new Operations(options),
    root, put, calls,
    disableTracking: () => { trackInstalls = false; },
    keepRemoved: () => { keepRemoved = true; },
    removeWorkspace: () => { workspaceAvailable = false; },
    removeUpstreamSkill: () => { listedNames = ["another-example"]; },
    setDetected: (ids: string[]) => { detectedAgents = ids; },
    reportTrackingFailure: () => { reportTrackingFailure = true; },
  };
}

test.each([[globalScope, workspace], [workspace, globalScope]])("preserves independent installs in %j and %j", async (first, second) => {
  const { operations, put } = await fixture();
  await put(first, ["codex"]);
  expect((await operations.getInventory(first))[0]).toMatchObject({ name: "example", status: "tracked" });
  const review = await operations.reviewInstall({ scope: second, skills: [skill], agentIds: ["codex"] });
  expect(await operations.confirmInstall(review.id)).toMatchObject([{ scope: second, status: "installed" }]);
  const remove = await operations.previewRemove(first, "example");
  expect(await operations.removeInstall(remove.id)).toMatchObject({ scope: first, status: "removed" });
  expect(await operations.getInventory(first)).toEqual([]);
  expect(await operations.getInventory(second)).toMatchObject([{ name: "example", scope: second }]);
});

test("surfaces files installed without a tracking entry", async () => {
  const { operations, disableTracking } = await fixture();
  disableTracking();
  const review = await operations.reviewInstall({ scope: workspace, skills: [skill], agentIds: ["codex"] });
  expect(await operations.confirmInstall(review.id)).toMatchObject([{ status: "tracking-failed", reason: expect.any(String) }]);
  expect(await operations.getInventory(workspace)).toMatchObject([{ status: "untracked" }]);
});

test("requires replacement review for another skill path in the same repository", async () => {
  const { operations, put, calls } = await fixture();
  const installed = await put(workspace, ["codex"]);
  installed.lockEntry = { ...installed.lockEntry!, skillPath: "skills/first/SKILL.md" };
  const selected = { ...skill, path: "skills/second" };
  const review = await operations.reviewInstall({ scope: workspace, skills: [selected], agentIds: ["codex"] });
  expect(review.conflicts).toMatchObject([{ skill: selected, reason: "different-source" }]);
  await expect(operations.confirmInstall(review.id)).rejects.toThrow("Review and confirm replacement");
  expect(calls).toHaveLength(0);
});

test("preserves a reported tracking failure even when an older lock entry is present", async () => {
  const { operations, reportTrackingFailure } = await fixture();
  reportTrackingFailure();
  const review = await operations.reviewInstall({ scope: workspace, skills: [skill], agentIds: ["codex"] });
  expect(await operations.confirmInstall(review.id)).toMatchObject([{ status: "tracking-failed" }]);
});

test("removes HTTP credentials from terminal-installed source in inventory and reviews", async () => {
  const { operations, put } = await fixture();
  const installed = await put(workspace, ["codex"]);
  const authenticated = "https://fixture-user:fixture-password@github.com/owner/tools?token=fixture-token";
  installed.sourceUrl = authenticated;
  installed.lockEntry = { ...installed.lockEntry!, source: authenticated, sourceUrl: authenticated };
  const published = "https://github.com/owner/tools";
  expect(await operations.getInventory(workspace)).toMatchObject([
    { sourceUrl: published, lockEntry: { source: published, sourceUrl: published } },
  ]);
  const review = await operations.previewRemove(workspace, "example");
  expect(review.install.sourceUrl).toBe(published);
});

test("a twin update is stale after the reviewed install changes", async () => {
  const { operations, twin, put, calls } = await fixture();
  await put(globalScope, ["codex"]);
  const [review, duplicate] = await Promise.all([
    operations.previewUpdate(globalScope, "example"),
    twin.previewUpdate(globalScope, "example"),
  ]);
  expect(review.comparison.status).toBe("unavailable");
  expect(await operations.applyUpdate(review.id)).toMatchObject({ status: "updated" });
  await expect(twin.applyUpdate(duplicate.id)).rejects.toThrow(/review/i);
  expect(calls).toHaveLength(1);
});

test("rechecks local contents before removing a reviewed copy", async () => {
  const { operations, put, calls } = await fixture();
  const installed = await put(workspace, ["codex"]);
  const review = await operations.previewRemove(workspace, "example");
  await writeFile(join(installed.path!, "SKILL.md"), "a local edit");
  await expect(operations.removeInstall(review.id)).rejects.toThrow(/review/i);
  expect(calls).toHaveLength(0);
});

test("rechecks independent agent copies before a destructive change", async () => {
  const { operations, put, calls } = await fixture();
  await put(workspace, ["codex", "claude-code"]);
  const targets = await operations.getAgentTargets(workspace);
  const claudePath = targets.find(({ id }) => id === "claude-code")!.path!;
  const independent = join(claudePath, "example");
  await mkdir(independent, { recursive: true });
  const document = join(independent, "SKILL.md");
  await writeFile(document, "version one");
  const review = await operations.previewRemove(workspace, "example", ["claude-code"]);
  expect(review.effective).toBe("agents");
  await writeFile(document, "a late edit in the Claude Code copy");
  await expect(operations.removeInstall(review.id)).rejects.toThrow(/review/i);
  expect(calls).toHaveLength(0);
});

test.each([true, false])("requires a detected retaining agent for partial removal (%s)", async (detected) => {
  const { operations, put, calls, setDetected } = await fixture();
  await put(workspace, ["codex", "claude-code"]);
  if (!detected) setDetected(["claude-code"]);
  const review = await operations.previewRemove(workspace, "example", ["claude-code"]);
  expect(review.effective).toBe(detected ? "agents" : "installation");
  expect(await operations.removeInstall(review.id)).toMatchObject({ status: "removed" });
  expect(calls[0]?.agentIds).toEqual(detected ? ["claude-code"] : undefined);
  expect(await operations.getInventory(workspace)).toHaveLength(detected ? 1 : 0);
});

test("does not promise partial removal when the detected reader's actual CLI path is absent", async () => {
  const { operations, put } = await fixture();
  const installed = await put(workspace, ["codex", "claude-code"]);
  await rm(installed.path!, { recursive: true });
  const legacy = join(installed.path!, "..", "legacy-directory");
  await mkdir(legacy);
  await writeFile(join(legacy, "SKILL.md"), "version one");
  installed.path = legacy;
  const review = await operations.previewRemove(workspace, "example", ["claude-code"]);
  expect(review.effective).toBe("installation");
});

test("turns a disappeared skill into a refreshable failure before the CLI can choose a similar name", async () => {
  const { operations, removeUpstreamSkill, calls } = await fixture();
  const review = await operations.reviewInstall({ scope: workspace, skills: [skill], agentIds: ["codex"] });
  removeUpstreamSkill();
  expect(await operations.confirmInstall(review.id)).toMatchObject([{ status: "failed", reason: expect.stringMatching(/refresh/i) }]);
  expect(calls).toEqual([]);
});

test("does not install when the reviewed workspace was closed", async () => {
  const { operations, removeWorkspace, calls } = await fixture();
  const review = await operations.reviewInstall({ scope: workspace, skills: [skill], agentIds: ["codex"] });
  removeWorkspace();
  await expect(operations.confirmInstall(review.id)).rejects.toThrow(/workspace/i);
  expect(calls).toEqual([]);
});

test("a second removal review cannot remove a copy that already disappeared", async () => {
  const { operations, twin, put, calls } = await fixture();
  await put(globalScope, ["codex"]);
  const first = await operations.previewRemove(globalScope, "example");
  const other = await twin.previewRemove(globalScope, "example");
  expect(await operations.removeInstall(first.id)).toMatchObject({ status: "removed" });
  await expect(twin.removeInstall(other.id)).rejects.toThrow(/review/i);
  expect(calls).toHaveLength(1);
});

test("accepts a replacement only against the original review token", async () => {
  const { operations, put } = await fixture();
  await put(workspace, ["codex"]);
  const replacement = { ...skill, source: "other/repository", sourceId: "other/repository" };
  const review = await operations.reviewInstall({ scope: workspace, skills: [replacement], agentIds: ["codex"] });
  expect(review.conflicts).toMatchObject([{ installedSource: "owner/tools" }]);
  await expect(operations.confirmInstall(review.id, true)).resolves.toMatchObject([{ status: "failed", reason: expect.stringMatching(/previous source/i) }]);
});

test("an exit-zero remove fails when the reviewed copy remains", async () => {
  const { operations, put, keepRemoved } = await fixture();
  await put(globalScope, ["codex"]);
  keepRemoved();
  const review = await operations.previewRemove(globalScope, "example");
  expect(await operations.removeInstall(review.id)).toMatchObject({ status: "failed" });
});

test("same canonical lock serializes separate processes while another root stays available", async () => {
  const { root } = await fixture();
  const { withMutationLock } = await import("../../src/host/mutation-lock");
  const state = join(root, "mutex");
  const project = join(root, "project");
  const alias = join(root, "alias");
  await symlink(project, alias, "junction");
  const path = join(project, "skills-lock.json");
  const modulePath = fileURLToPath(new URL("../../src/host/mutation-lock.ts", import.meta.url));
  const worker = `
    import { withMutationLock } from ${JSON.stringify(modulePath)};
    await withMutationLock(process.argv[1], process.argv[2], async () => {
      console.log("held");
      await Bun.stdin.text();
    });
  `;
  const child = Bun.spawn([process.execPath, "-e", worker, state, path], { stdin: "pipe", stdout: "pipe" });
  try {
    const reader = child.stdout.getReader();
    const chunk = await reader.read();
    expect(new TextDecoder().decode(chunk.value)).toBe("held\n");
    const sameRoot = withMutationLock(state, join(alias, "skills-lock.json"), async () => "contended", { timeoutMs: 100 });
    const anotherRoot = withMutationLock(state, join(root, "home", "skills-lock.json"), async () => "independent");
    expect(await anotherRoot).toBe("independent");
    await expect(sameRoot).rejects.toThrow(/busy/i);
    child.stdin.end();
    expect(await child.exited).toBe(0);
    await expect(withMutationLock(state, path, async () => "released")).resolves.toBe("released");
  } finally {
    child.kill();
    await child.exited;
  }
});

test("a process exiting while it owns a lock releases the scope for a later operation", async () => {
  const { root } = await fixture();
  const { withMutationLock } = await import("../../src/host/mutation-lock");
  const state = join(root, "mutex");
  const path = join(root, "home", "skills-lock.json");
  const modulePath = fileURLToPath(new URL("../../src/host/mutation-lock.ts", import.meta.url));
  const worker = `
    import { withMutationLock } from ${JSON.stringify(modulePath)};
    await withMutationLock(process.argv[1], process.argv[2], async () => process.exit(8));
  `;
  const child = Bun.spawn([process.execPath, "-e", worker, state, path]);
  expect(await child.exited).toBe(8);
  await expect(withMutationLock(state, path, async () => "recovered")).resolves.toBe("recovered");
});

test("reconciles real CLI installation, update, and removal against the local Git fixture", async () => {
  const { Operations } = await import("../../src/host/operations");
  const fixture = await createSkillRepositoryFixture();
  roots.push(fixture.root);
  const runner = createSkillsRunner({
    extensionPath: fileURLToPath(new URL("../..", import.meta.url)),
    nodePath: process.env.SKILLS_TEST_NODE_PATH,
    env: fixture.env,
  });
  const scope = { kind: "workspace", folderUri: pathToFileURL(fixture.workspace).href } as const;
  const cli = createSkillsCli({ runner, resolveWorkspace: fileURLToPath });
  const operations = new Operations({ cli, lockDirectory: join(fixture.root, "extension-storage", "locks") });
  const ref = { name: "cli-fixture", source: fixture.source, sourceId: fixture.source };
  const install = await operations.reviewInstall({ scope, skills: [ref], agentIds: ["codex"] });
  expect(await operations.confirmInstall(install.id)).toMatchObject([{ status: "installed", scope }]);
  expect(await operations.getInventory(scope)).toMatchObject([{ name: ref.name, lockEntry: { commit: fixture.commit } }]);

  const revision = await fixture.publishUpdate();
  expect((await operations.checkUpdates(scope)).entries).toContainEqual(expect.objectContaining({ name: ref.name, status: "update" }));
  const update = await operations.previewUpdate(scope, ref.name);
  expect(update.comparison.status).toBe("unavailable");
  expect(await operations.applyUpdate(update.id)).toMatchObject({ status: "updated", scope });
  expect(await operations.getInventory(scope)).toMatchObject([{ name: ref.name, lockEntry: { commit: revision } }]);

  const remove = await operations.previewRemove(scope, ref.name);
  expect(await operations.removeInstall(remove.id)).toMatchObject({ status: "removed", scope });
  expect(await operations.getInventory(scope)).toEqual([]);
}, 30_000);
