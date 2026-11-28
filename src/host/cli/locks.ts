import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { LockEntry, Scope, Tracking } from "../../shared/contracts";
import { isRecord, nonempty } from "./runner";

export function getTrackingPath(scope: Scope, cwd: string, home: string, xdgStateHome?: string) {
  if (scope.kind === "workspace") return join(cwd, "skills-lock.json");
  if (xdgStateHome) return resolve(cwd, xdgStateHome, "skills", ".skill-lock.json");
  return join(home, ".agents", ".skill-lock.json");
}

function decodeEntry(raw: unknown, scope: Scope): LockEntry | undefined {
  if (!isRecord(raw) || !nonempty(raw.source) || !nonempty(raw.sourceType)) return;
  const hashKey = scope.kind === "workspace" ? "computedHash" : "skillFolderHash";
  const entry: LockEntry = { source: raw.source, sourceType: raw.sourceType };
  for (const key of ["sourceUrl", "skillPath", "commit", "ref", "skillName", "hash"] as const) {
    const value = raw[key === "hash" ? hashKey : key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return;
    entry[key] = value;
  }
  return entry;
}

export async function readTrackingFile(path: string, scope: Scope): Promise<Tracking> {
  const entries: Record<string, LockEntry> = Object.create(null);
  const invalidEntries: string[] = [];
  const base = { path, entries, invalidEntries };
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { ...base, status: "missing" };
    return { ...base, status: "unavailable", reason: "Could not read the Skills CLI lockfile." };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch {
    return { ...base, status: "unavailable", reason: "The Skills CLI lockfile contains invalid JSON." };
  }
  if (!isRecord(raw) || !isRecord(raw.skills) || typeof raw.version !== "number") {
    return { ...base, status: "unavailable", reason: "The Skills CLI lockfile has an invalid format." };
  }
  const version = raw.version;
  const supportedVersion = scope.kind === "workspace" ? version === 1 || version === 2 : version === 3;
  if (!supportedVersion) {
    return { ...base, version, status: "unavailable", reason: `Unsupported Skills CLI lockfile version ${version}.` };
  }
  for (const [name, value] of Object.entries(raw.skills)) {
    const entry = nonempty(name) ? decodeEntry(value, scope) : undefined;
    if (entry) entries[name] = entry;
    else invalidEntries.push(name);
  }
  if (invalidEntries.length) {
    return { ...base, version, status: "unavailable", reason: "The Skills CLI lockfile contains malformed skill entries." };
  }
  return { ...base, version, status: "available" };
}
