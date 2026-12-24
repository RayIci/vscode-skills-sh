import { randomUUID } from "node:crypto";
import type { SkillRef } from "../shared/contracts";

export type RepositoryRef = Pick<SkillRef, "source" | "sourceId">;

export type SavedEntry =
  | { kind: "skill"; skill: SkillRef }
  | { kind: "repository"; repository: RepositoryRef };

export interface SavedCollection {
  id: string;
  name: string;
  entries: SavedEntry[];
}

export interface SavedState {
  version: 1;
  favorites: SkillRef[];
  repositories: RepositoryRef[];
  collections: SavedCollection[];
}

export type SavedAction =
  | { type: "favorite.add" | "favorite.remove"; skill: SkillRef }
  | { type: "repository.add" | "repository.remove"; repository: RepositoryRef }
  | { type: "collection.create"; name: string; entries?: SavedEntry[] }
  | { type: "collection.rename"; id: string; name: string; entries?: SavedEntry[] }
  | { type: "collection.delete"; id: string }
  | { type: "collection.entry.add" | "collection.entry.remove"; id: string; entry: SavedEntry };

interface SavedStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

const storageKey = "skillsManager.saved";
const pendingWrites = new WeakMap<SavedStorage, Promise<unknown>>();

export function enableSavedSync(storage: { setKeysForSync(keys: readonly string[]): void }) {
  storage.setKeysForSync([storageKey]);
}

export function savedSkillId(skill: SkillRef): string {
  return JSON.stringify([skill.sourceId, skill.ref ?? null, skill.name]);
}

export function savedEntryId(entry: SavedEntry): string {
  return entry.kind === "skill" ? savedSkillId(entry.skill) : JSON.stringify([entry.repository.sourceId]);
}

function uniqueEntries(entries: SavedEntry[] = []): SavedEntry[] {
  const known = new Set<string>();
  return entries.filter((entry) => {
    const id = savedEntryId(entry);
    if (known.has(id)) return false;
    known.add(id);
    return true;
  });
}

function editEntries<T>(entries: T[], entry: T, key: (value: T) => string, add: boolean): T[] {
  const identity = key(entry);
  const without = entries.filter((item) => key(item) !== identity);
  if (!add) return without;
  return without.length === entries.length ? [...entries, entry] : entries;
}

function collectionName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error("Enter a collection name between 1 and 120 characters.");
  }
  return trimmed;
}

export class SavedStore {
  constructor(private readonly storage: SavedStorage) {}

  readSaved(): SavedState {
    const stored = this.storage.get<SavedState>(storageKey);
    if (stored === undefined) return { version: 1, favorites: [], repositories: [], collections: [] };
    if (stored?.version !== 1 || !Array.isArray(stored.favorites) ||
      !Array.isArray(stored.repositories) || !Array.isArray(stored.collections)) {
      throw new Error("Saved items use an unsupported or unreadable storage format.");
    }
    return structuredClone(stored);
  }

  applySavedAction(action: SavedAction): Promise<SavedState> {
    const pending = (pendingWrites.get(this.storage) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        const state = this.readSaved();
        switch (action.type) {
          case "favorite.add":
          case "favorite.remove":
            state.favorites = editEntries(state.favorites, action.skill, savedSkillId, action.type === "favorite.add");
            break;
          case "repository.add":
          case "repository.remove":
            state.repositories = editEntries(state.repositories, action.repository, (entry) => entry.sourceId, action.type === "repository.add");
            break;
          case "collection.create":
            state.collections.push({ id: randomUUID(), name: collectionName(action.name), entries: uniqueEntries(action.entries) });
            break;
          default: {
            const collection = state.collections.find(({ id }) => id === action.id);
            if (!collection) throw new Error("This collection is no longer in Saved.");
            switch (action.type) {
              case "collection.rename":
                collection.name = collectionName(action.name);
                if (action.entries) collection.entries = uniqueEntries(action.entries);
                break;
              case "collection.delete":
                state.collections = state.collections.filter(({ id }) => id !== action.id);
                break;
              case "collection.entry.add":
              case "collection.entry.remove":
                collection.entries = editEntries(collection.entries, action.entry, savedEntryId, action.type === "collection.entry.add");
                break;
            }
          }
        }
        await this.storage.update(storageKey, state);
        return structuredClone(state);
      });
    pendingWrites.set(this.storage, pending);
    return pending;
  }
}
