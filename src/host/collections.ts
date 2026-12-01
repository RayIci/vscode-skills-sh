import { randomUUID } from "node:crypto";
import type { InstallOutcome, Scope, SkillRef } from "../shared/contracts";
import { sanitizeInstallName } from "../shared/skill-identity";
import type { InstallConflict, InstallReview, Operations } from "./operations";
import { savedSkillId, type SavedEntry, type SavedStore } from "./saved";

export interface CollectionItem {
  id: string;
  skill: SkillRef;
  conflict?: InstallConflict;
}

export interface CollectionPreview {
  id: string;
  scope: Scope;
  items: CollectionItem[];
  collisions: { name: string; itemIds: string[] }[];
  unresolved: { entry: SavedEntry; reason: string }[];
}

interface CollectionSelection {
  itemIds: readonly string[];
  agentIds: readonly string[];
  acceptReplacements?: boolean;
}

export interface CollectionItemResult extends CollectionItem {
  outcome: InstallOutcome;
}

export interface CollectionResult {
  id: string;
  scope: Scope;
  agentIds: string[];
  succeeded: CollectionItemResult[];
  skipped: CollectionItemResult[];
  failed: CollectionItemResult[];
}

interface Options {
  saved: SavedStore;
  operations: Pick<Operations, "getInstallConflicts" | "reviewInstall" | "confirmInstall">;
  listRepository(source: string): Promise<readonly SkillRef[]>;
}

interface PendingInstall {
  scope: Scope;
  agentIds: string[];
  items: CollectionItem[];
  acceptReplacements: boolean;
}

interface Batch {
  install: PendingInstall;
  items: CollectionItemResult[];
}

function put<T>(history: Map<string, T>, id: string, entry: T): void {
  history.set(id, entry);
  if (history.size > 100) {
    const oldest = history.keys().next().value;
    if (oldest) history.delete(oldest);
  }
}

function results(id: string, batch: Batch): CollectionResult {
  return structuredClone({
    id,
    scope: batch.install.scope,
    agentIds: batch.install.agentIds,
    succeeded: batch.items.filter(({ outcome }) => outcome.status === "installed"),
    skipped: batch.items.filter(({ outcome }) => outcome.status === "skipped"),
    failed: batch.items.filter(({ outcome }) => outcome.status === "failed" || outcome.status === "tracking-failed"),
  });
}

function verifyConflicts(slots: CollectionItem[], conflicts: InstallConflict[]): void {
  const changed = conflicts.some((conflict) => {
    const reviewed = slots.find(({ id }) => id === savedSkillId(conflict.skill))?.conflict;
    return !reviewed || reviewed.installedSource !== conflict.installedSource || reviewed.reason !== conflict.reason;
  });
  if (changed) throw new Error("The existing installation changed. Open a fresh preview to review the replacement.");
}

export class Collections {
  private readonly previews = new Map<string, CollectionPreview>();
  private readonly installs = new Map<string, PendingInstall>();
  private readonly batches = new Map<string, Batch>();
  private readonly retries = new Map<string, { resultId: string; itemId: string; needsAcknowledgement: boolean }>();
  private readonly retrying = new Set<string>();

  constructor(private readonly options: Options) {}

  async previewCollection(id: string, scope: Scope): Promise<CollectionPreview> {
    const collection = this.options.saved.readSaved().collections.find((entry) => entry.id === id);
    if (!collection) throw new Error("This collection is no longer in Saved.");
    return this.previewEntries(collection.entries, scope);
  }

  async previewEntries(entries: readonly SavedEntry[], scope: Scope): Promise<CollectionPreview> {
    const repositories = new Map<string, Promise<readonly SkillRef[]>>();
    const resolved = await Promise.all(entries.map(async (entry) => {
      const source = entry.kind === "skill" ? entry.skill.source : entry.repository.source;
      let listed = repositories.get(source);
      if (!listed) {
        listed = Promise.resolve().then(() => this.options.listRepository(source));
        repositories.set(source, listed);
      }
      try {
        const skills = await listed;
        if (entry.kind === "repository") {
          return skills.length ? { skills } : { failure: { entry, reason: "No installable skills were found in this repository." } };
        }
        if (skills.some(({ name }) => name === entry.skill.name)) return { skills: [entry.skill] };
        return { failure: { entry, reason: "The saved skill is no longer available from this repository." } };
      } catch (error) {
        return { failure: { entry, reason: error instanceof Error ? error.message : "Could not resolve the saved source." } };
      }
    }));
    const skills = new Map<string, SkillRef>();
    const unresolved: CollectionPreview["unresolved"] = [];
    for (const entry of resolved) {
      if (entry.failure) {
        unresolved.push(entry.failure);
        continue;
      }
      for (const skill of entry.skills) {
        const id = savedSkillId(skill);
        const existing = skills.get(id);
        if (!existing || (!existing.path && skill.path)) skills.set(id, skill);
      }
    }
    const conflicts = new Map((await this.options.operations.getInstallConflicts(scope, [...skills.values()]))
      .map((conflict) => [savedSkillId(conflict.skill), conflict]));
    const items = [...skills].map(([id, skill]) => ({ id, skill, conflict: conflicts.get(id) }));
    const names = new Map<string, string[]>();
    for (const item of items) {
      const name = sanitizeInstallName(item.skill.name);
      const ids = names.get(name) ?? [];
      ids.push(item.id);
      names.set(name, ids);
    }
    const preview: CollectionPreview = {
      id: randomUUID(), scope, items, unresolved,
      collisions: [...names].flatMap(([name, itemIds]) => itemIds.length > 1 ? [{ name, itemIds }] : []),
    };
    put(this.previews, preview.id, structuredClone(preview));
    return preview;
  }

  async reviewCollection(previewId: string, selection: CollectionSelection): Promise<InstallReview> {
    const preview = this.previews.get(previewId);
    if (!preview) throw new Error("This collection preview has expired. Open the collection again.");
    const selected = new Set(selection.itemIds);
    const items = preview.items.filter(({ id }) => selected.has(id));
    if (!items.length || items.length !== selected.size) throw new Error("Select available skills from this preview.");
    if (preview.collisions.some(({ itemIds }) => itemIds.filter((id) => selected.has(id)).length > 1)) {
      throw new Error("Choose one source per conflicting install name.");
    }
    const review = await this.reviewItems(preview.scope, items, selection.agentIds, !!selection.acceptReplacements);
    put(this.installs, review.id, {
      scope: preview.scope,
      agentIds: [...review.agentIds],
      items,
      acceptReplacements: !!selection.acceptReplacements,
    });
    return review;
  }

  private async reviewItems(scope: Scope, items: CollectionItem[], agentIds: readonly string[], acceptReplacements: boolean) {
    const skills = items.map(({ skill }) => skill);
    const conflicts = await this.options.operations.getInstallConflicts(scope, skills);
    verifyConflicts(items, conflicts);
    if (conflicts.length && !acceptReplacements) throw new Error("Review and confirm replacement of the existing installation.");
    const review = await this.options.operations.reviewInstall({ scope, skills, agentIds, acceptReplacements });
    verifyConflicts(items, review.conflicts);
    return review;
  }

  async installCollection(reviewId: string): Promise<CollectionResult> {
    const install = this.installs.get(reviewId);
    if (!install) throw new Error("This collection review has expired. Open it again before installing.");
    this.installs.delete(reviewId);
    const outcomes = await this.options.operations.confirmInstall(reviewId);
    const batch = { install, items: this.reconcileItems(install, outcomes) };
    const id = randomUUID();
    put(this.batches, id, batch);
    return results(id, batch);
  }

  private reconcileItems(install: PendingInstall, outcomes: InstallOutcome[]): CollectionItemResult[] {
    return install.items.map((item) => ({
      ...item,
      outcome: outcomes.find(({ name }) => name === item.skill.name) ?? {
        scope: install.scope, name: item.skill.name, status: "failed", reason: "The CLI returned no result for this skill.",
      },
    }));
  }

  private takeFailed(resultId: string, itemId: string) {
    const batch = this.batches.get(resultId);
    const item = batch?.items.find(({ id }) => id === itemId);
    if (!batch || !item || (item.outcome.status !== "failed" && item.outcome.status !== "tracking-failed")) {
      throw new Error("Only a failed item from this collection result can be retried.");
    }
    return { batch, item };
  }

  async reviewRetry(resultId: string, itemId: string): Promise<InstallReview> {
    const { batch, item } = this.takeFailed(resultId, itemId);
    const { scope, agentIds, acceptReplacements } = batch.install;
    const review = await this.options.operations.reviewInstall({ scope, skills: [item.skill], agentIds });
    const [conflict] = review.conflicts;
    const accepted = acceptReplacements && !!conflict && conflict.installedSource === item.conflict?.installedSource
      && conflict.reason === item.conflict?.reason;
    const needsAcknowledgement = !!review.conflicts.length && !accepted;
    put(this.retries, review.id, { resultId, itemId, needsAcknowledgement });
    return review;
  }

  async retryCollectionItem(resultId: string, itemId: string, reviewId?: string, acceptReplacements = false): Promise<CollectionResult> {
    const key = JSON.stringify([resultId, itemId]);
    if (this.retrying.has(key)) throw new Error("This collection item is already being retried.");
    const { batch, item } = this.takeFailed(resultId, itemId);
    this.retrying.add(key);
    try {
      const id = reviewId ?? (await this.reviewRetry(resultId, itemId)).id;
      const retry = this.retries.get(id);
      if (!retry || retry.resultId !== resultId || retry.itemId !== itemId) {
        throw new Error("This retry review has expired. Review the item again before retrying.");
      }
      if (retry.needsAcknowledgement && (!reviewId || !acceptReplacements)) {
        throw new Error("Review and confirm replacement before retrying this installation.");
      }
      this.retries.delete(id);
      const outcomes = await this.options.operations.confirmInstall(id, acceptReplacements || !retry.needsAcknowledgement);
      const [retried] = this.reconcileItems({ ...batch.install, items: [item] }, outcomes);
      batch.items = batch.items.map((candidate) => candidate.id === itemId && retried ? retried : candidate);
      return results(resultId, batch);
    } finally {
      this.retrying.delete(key);
    }
  }
}
