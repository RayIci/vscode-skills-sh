import { expect, test } from "bun:test";
import type { InstallOutcome, SkillRef } from "../../src/shared/contracts";
import type { SavedStore } from "../../src/host/saved";

const workspace = { kind: "workspace", folderUri: "file:///workspace" } as const;
const agentIds = ["claude-code", "codex"];
const repo = { source: "owner/tools", sourceId: "owner/tools" };
const other = { source: "another/tools", sourceId: "another/tools" };
const unavailable = { source: "offline/tools", sourceId: "offline/tools" };
const skill = { ...repo, name: "example" };
const extra = { ...repo, name: "extra" };
const collision = { ...other, name: "example" };

function storage() {
  const records = new Map<string, unknown>();
  const state: ConstructorParameters<typeof SavedStore>[0] = {
    get: <T>(key: string): T | undefined => structuredClone(records.get(key)) as T | undefined,
    update: async (key, value) => { records.set(key, structuredClone(value)); },
  };
  return state;
}

test("persists favorites, repository bookmarks, and collections across store instances", async () => {
  const { SavedStore } = await import("../../src/host/saved");
  const state = storage();
  const store = new SavedStore(state);
  await store.applySavedAction({ type: "favorite.add", skill });
  await store.applySavedAction({ type: "repository.add", repository: repo });
  const created = await store.applySavedAction({ type: "collection.create", name: "Work" });
  const id = created.collections[0]!.id;
  await store.applySavedAction({ type: "collection.entry.add", id, entry: { kind: "repository", repository: repo } });
  const reopened = new SavedStore(state);
  expect(reopened.readSaved()).toMatchObject({
    version: 1, favorites: [skill], repositories: [repo], collections: [{ id, name: "Work", entries: [{ kind: "repository", repository: repo }] }],
  });
  await reopened.applySavedAction({ type: "collection.rename", id, name: "Development" });
  expect(store.readSaved().collections[0]?.name).toBe("Development");
});

test("registers the existing Saved key and preserves multiple collections across sync", async () => {
  const { enableSavedSync, SavedStore } = await import("../../src/host/saved");
  const work = storage();
  const personal = storage();
  const workStore = new SavedStore(work);
  const personalStore = new SavedStore(personal);
  const before = await workStore.applySavedAction({ type: "collection.create", name: "Work", entries: [{ kind: "skill", skill }] });
  let syncKeys: readonly string[] = [];
  enableSavedSync({ setKeysForSync(keys) { syncKeys = keys; } });
  expect(syncKeys).toEqual(["skillsManager.saved"]);

  for (const key of syncKeys) await personal.update(key, work.get(key));
  expect(personalStore.readSaved().collections).toEqual(before.collections);
  const { collections } = await personalStore.applySavedAction({
    type: "collection.create", name: "Personal", entries: [{ kind: "repository", repository: other }],
  });
  for (const key of syncKeys) await work.update(key, personal.get(key));
  expect(workStore.readSaved().collections).toEqual(collections);
  expect(collections.map(({ name }) => name)).toEqual(["Work", "Personal"]);
});

test("creates and edits collection membership with its name in a single write", async () => {
  const { SavedStore } = await import("../../src/host/saved");
  const state = storage();
  const update = state.update;
  const writes: unknown[] = [];
  state.update = async (key, value) => {
    writes.push(value);
    await update(key, value);
  };
  const store = new SavedStore(state);
  const favorite = { kind: "skill", skill } as const;
  const repository = { kind: "repository", repository: repo } as const;
  const created = await store.applySavedAction({ type: "collection.create", name: "Work", entries: [favorite, favorite, repository] });
  const id = created.collections[0]!.id;
  expect(writes).toHaveLength(1);
  expect(created.collections).toEqual([{ id, name: "Work", entries: [favorite, repository] }]);

  await store.applySavedAction({ type: "collection.rename", id, name: "Development", entries: [repository] });
  expect(writes).toHaveLength(2);
  expect(store.readSaved().collections).toEqual([{ id, name: "Development", entries: [repository] }]);

  await store.applySavedAction({ type: "collection.rename", id, name: "Development", entries: [] });
  expect(store.readSaved().collections).toEqual([{ id, name: "Development", entries: [] }]);
});

test("previews live repository updates with stable source identities and isolates unresolved entries", async () => {
  const { Collections } = await import("../../src/host/collections");
  const { SavedStore } = await import("../../src/host/saved");
  const saved = new SavedStore(storage());
  const { collections } = await saved.applySavedAction({ type: "collection.create", name: "Development" });
  const id = collections[0]!.id;
  for (const entry of [
    { kind: "skill", skill: { ...skill, path: "skills/example" } },
    { kind: "repository", repository: repo },
    { kind: "repository", repository: other },
    { kind: "repository", repository: unavailable },
  ] as const) {
    await saved.applySavedAction({ type: "collection.entry.add", id, entry });
  }
  const contents = new Map<string, SkillRef[]>([[repo.source, [skill]], [other.source, [collision]]]);
  const manager = new Collections({
    saved,
    listRepository: async (source) => { const skills = contents.get(source); if (!skills) throw new Error("offline"); return skills; },
    operations: {
      getInstallConflicts: async () => [],
      reviewInstall: async () => { throw new Error("confirmation not expected"); },
      confirmInstall: async () => { throw new Error("install not expected"); },
    },
  });
  const first = await manager.previewCollection(id, workspace);
  expect(first.items.map(({ skill: entry }) => [entry.sourceId, entry.name])).toEqual([
    ["owner/tools", "example"], ["another/tools", "example"],
  ]);
  expect(first.collisions).toMatchObject([{ name: "example", itemIds: first.items.map(({ id }) => id) }]);
  expect(first.unresolved).toMatchObject([{ entry: { repository: unavailable }, reason: "offline" }]);
  contents.set(repo.source, [skill, extra]);
  expect((await manager.previewCollection(id, workspace)).items.map(({ skill: entry }) => entry.name)).toEqual(["example", "extra", "example"]);
  await expect(manager.reviewCollection(first.id, { itemIds: first.items.map(({ id }) => id), agentIds })).rejects.toThrow(/choose/i);
});

test("batch failures retain successes and retry only the failed skill at the original targets", async () => {
  const { Collections } = await import("../../src/host/collections");
  const { SavedStore } = await import("../../src/host/saved");
  const saved = new SavedStore(storage());
  const attempts: { skills: readonly SkillRef[]; scope: typeof workspace; agentIds: readonly string[] }[] = [];
  let firstAttempt = true;
  const manager = new Collections({
    saved,
    listRepository: async () => [skill, extra],
    operations: {
      getInstallConflicts: async () => [{ skill: extra, installedSource: "conflicting/tools" }],
      reviewInstall: async (request) => {
        attempts.push(request as (typeof attempts)[number]);
        return {
          id: String(attempts.length), scope: request.scope, skills: [...request.skills], agentIds: [...request.agentIds],
          targets: [], commands: [],
          conflicts: request.skills.some((entry) => entry.name === extra.name) ? [{ skill: extra, installedSource: "conflicting/tools" }] : [],
        };
      },
      confirmInstall: async (id) => {
        const attempt = attempts[Number(id) - 1]!;
        const outcomes: InstallOutcome[] = attempt.skills.map((entry) => ({
          name: entry.name, scope: attempt.scope,
          status: entry.name === extra.name && firstAttempt ? "failed" : "installed",
        }));
        firstAttempt = false;
        return outcomes;
      },
    },
  });
  const preview = await manager.previewEntries([{ kind: "repository", repository: repo }], workspace);
  expect(preview.items[1]?.conflict).toMatchObject({ installedSource: "conflicting/tools" });
  const selection = { itemIds: preview.items.map(({ id }) => id), agentIds: [...agentIds] };
  await expect(manager.reviewCollection(preview.id, selection)).rejects.toThrow(/replacement/i);
  const review = await manager.reviewCollection(preview.id, { ...selection, acceptReplacements: true });
  const batch = await manager.installCollection(review.id);
  expect(batch.succeeded).toMatchObject([{ skill, outcome: { status: "installed" } }]);
  expect(batch.failed).toMatchObject([{ skill: extra, outcome: { status: "failed" } }]);
  const retry = await manager.retryCollectionItem(batch.id, batch.failed[0]!.id);
  expect(retry.succeeded).toMatchObject([{ skill, outcome: { status: "installed" } }, { skill: extra, outcome: { status: "installed" } }]);
  expect(retry.failed).toEqual([]);
  expect(attempts).toMatchObject([{ scope: workspace, agentIds, skills: [skill, extra] }, { scope: workspace, agentIds, skills: [extra] }]);
});

test("a retry cannot overwrite a newly conflicting copy until the user acknowledges its fresh review", async () => {
  const { Collections } = await import("../../src/host/collections");
  const { SavedStore } = await import("../../src/host/saved");
  let attempt = 0;
  const manager = new Collections({
    saved: new SavedStore(storage()),
    listRepository: async () => [skill],
    operations: {
      getInstallConflicts: async () => attempt ? [{ skill, installedSource: null }] : [],
      reviewInstall: async ({ scope, agentIds }) => ({
        id: String(attempt), scope, skills: [skill], agentIds: [...agentIds], targets: [], commands: [],
        conflicts: attempt ? [{ skill, installedSource: null }] : [],
      }),
      confirmInstall: async (_, acknowledged) => [{
        scope: workspace,
        name: skill.name,
        status: ++attempt === 1 ? "tracking-failed" : acknowledged ? "installed" : "failed",
      }],
    },
  });
  const preview = await manager.previewEntries([{ kind: "repository", repository: repo }], workspace);
  const review = await manager.reviewCollection(preview.id, { itemIds: [preview.items[0]!.id], agentIds });
  const batch = await manager.installCollection(review.id);
  const itemId = batch.failed[0]!.id;
  const retry = await manager.reviewRetry(batch.id, itemId);
  expect(retry.conflicts).toMatchObject([{ installedSource: null }]);
  await expect(manager.retryCollectionItem(batch.id, itemId, retry.id)).rejects.toThrow(/confirm replacement/i);
  const retried = await manager.retryCollectionItem(batch.id, itemId, retry.id, true);
  expect(retried.succeeded).toMatchObject([{ skill }]);
});
