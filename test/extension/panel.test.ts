import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import catalogSeed from "../../catalog/v1.json";
import manifest from "../../package.json";
import { createPanelActions } from "../../src/host/actions";
import { registerPreviewDocuments } from "../../src/host/preview-documents";
import type { InstallReview, MutationOutcome, RemoveReview, UpdateReview } from "../../src/host/operations";
import type { RequestName } from "../../src/shared/protocol";
import type { InstallOutcome, InstalledSkill, Scope, SkillRef, UpdateCheck } from "../../src/shared/contracts";
import { parseRecommendationCatalog, type RecommendationsData } from "../../src/shared/recommendations";
import { createSkillRepositoryFixture } from "../fixtures/skills-1.9.1/repository";

export async function run() {
  await vscode.commands.executeCommand("skillsManager.open");
  await vscode.commands.executeCommand("skillsManager.open");
  const managerTabs = vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.label === "Skills Manager");
  assert.equal(managerTabs.length, 1, "Both opens must reveal the same editor tab");
  const previewContext = { subscriptions: [] as vscode.Disposable[] };
  try {
    const open = registerPreviewDocuments(previewContext, "skills-manager-fixture");
    await open("snapshot", "reference/guide.md", "# Snapshot");
    const document = vscode.window.activeTextEditor?.document;
    assert.equal(document?.uri.scheme, "skills-manager-fixture");
    assert.equal(document.getText(), "# Snapshot");
  } finally {
    for (const subscription of previewContext.subscriptions) subscription.dispose();
  }
  await lifecycle();
  console.log("Verified launch and an isolated CLI lifecycle in the local VS Code extension host.");
}

async function lifecycle() {
  const fixture = await createSkillRepositoryFixture();
  const originalEnvironment = new Map<string, string | undefined>();
  try {
    // The fixture overrides only this disposable extension host process.
    for (const [key, value] of Object.entries(fixture.env)) {
      if (value === undefined || value === process.env[key]) continue;
      originalEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const workspace = vscode.workspace.workspaceFolders?.[0];
    const extension = vscode.extensions.getExtension(`${manifest.publisher}.${manifest.name}`);
    assert.ok(workspace && extension, "A local workspace and the extension are required");
    const profile = new Map<string, unknown>();
    const actions = createPanelActions({
      extensionPath: extension!.extensionPath,
      globalStorageUri: vscode.Uri.file(join(fixture.root, "extension storage")),
      globalState: {
        get<T>(key: string) { return profile.get(key) as T | undefined; },
        async update(key: string, value: unknown) { profile.set(key, value); },
      },
    } as unknown as vscode.ExtensionContext);
    const signal = AbortSignal.timeout(55_000);
    const runAction = <T>(name: RequestName, payload: unknown) =>
      actions.run(name, payload, signal) as Promise<T>;
    const project: Scope = { kind: "workspace", folderUri: workspace!.uri.toString() };
    const global: Scope = { kind: "global" };

    try {
      const catalog = await runAction<RecommendationsData>("recommendations", undefined);
      assert.deepEqual(catalog.sections, parseRecommendationCatalog(catalogSeed), "The packaged extension should expose the offline catalog");
      const repository = await runAction<{ skills: { ref: SkillRef }[] }>("repository", { source: fixture.source });
      const selected = repository.skills.find(({ ref }) => ref.name === "cli-fixture");
      assert.ok(selected, "The compatible fixture repository should enumerate its skill");
      for (const scope of [project, global]) {
        const review: InstallReview = await runAction("reviewInstall", { scope, skills: [selected.ref], agentIds: ["codex"] });
        const result: InstallOutcome[] = await runAction("install", { id: review.id });
        assert.equal(result[0]?.status, "installed", JSON.stringify(result));
      }
      const first = await runAction<InstalledSkill[]>("inventory", { scope: project });
      assert.equal(first[0]?.lockEntry?.commit, fixture.commit);
      assert.equal(first[0]?.sourceId, selected.ref.sourceId);
      const preview = await runAction<{ kind: string; text?: string }>("readInstalled", { scope: project, name: "cli-fixture", path: "SKILL.md" });
      assert.equal(preview.kind, "text");
      assert.match(preview.text!, /Revision 1/);

      const commit = await fixture.publishUpdate();
      const check = await runAction<UpdateCheck>("check", { scope: project });
      assert.ok(check.entries.some(({ name, status }) => name === "cli-fixture" && status === "update"));
      const update = await runAction<UpdateReview>("reviewUpdate", { scope: project, name: "cli-fixture" });
      assert.equal((await runAction<MutationOutcome>("update", { id: update.id })).status, "updated");
      const tracking = JSON.parse(await readFile(join(workspace!.uri.fsPath, "skills-lock.json"), "utf8"));
      assert.equal(tracking.skills["cli-fixture"].commit, commit);
      assert.equal((await runAction<InstalledSkill[]>("inventory", { scope: global }))[0]?.lockEntry?.commit, fixture.commit);
      const remove = await runAction<RemoveReview>("reviewRemove", { scope: global, name: "cli-fixture" });
      assert.equal((await runAction<MutationOutcome>("remove", { id: remove.id })).status, "removed");
      assert.equal((await runAction<InstalledSkill[]>("inventory", { scope: global })).length, 0);
      assert.equal((await runAction<InstalledSkill[]>("inventory", { scope: project })).length, 1);
    } finally {
      actions.dispose();
    }
  } finally {
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fixture.dispose();
  }
}
