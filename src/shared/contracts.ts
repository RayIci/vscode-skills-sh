export type Scope =
  | { kind: "global" }
  | { kind: "workspace"; folderUri: string };

export interface SkillRef {
  sourceId: string;
  source: string;
  name: string;
  ref?: string;
  path?: string;
}

export interface LockEntry {
  source: string;
  sourceType: string;
  sourceUrl?: string;
  skillPath?: string;
  commit?: string;
  hash?: string;
  ref?: string;
  skillName?: string;
}

export interface Tracking {
  status: "available" | "missing" | "unavailable";
  path: string;
  version?: number;
  entries: Record<string, LockEntry>;
  invalidEntries: string[];
  reason?: string;
}

export interface AgentInfo {
  id: string;
  displayName: string;
  projectPath: string;
  globalPath: string | null;
  declaredGlobalPath?: string;
  sharesProjectDirectory: boolean;
  sharesGlobalDirectory: boolean;
}

export interface InstalledSkill {
  name: string;
  scope: Scope;
  path: string | null;
  agents: string[];
  agentIds: string[];
  source: string | null;
  sourceId?: string;
  sourceUrl: string | null;
  sourceType: string | null;
  renamedFrom: string | null;
  status: "tracked" | "modified" | "untracked" | "missing";
  lockEntry?: LockEntry;
}

export interface InstallRequest {
  source: string;
  skillNames: readonly string[];
  agentIds: readonly string[];
  scope: Scope;
  acknowledgeReplacement?: boolean;
}

export interface InstallOutcome {
  name: string;
  scope: Scope;
  status: "installed" | "skipped" | "failed" | "tracking-failed";
  path?: string;
  agents?: string[];
  hash?: string;
  source?: string;
  reason?: string;
}

export interface RepositorySkill {
  name: string;
  description: string;
  pluginName?: string;
}

export interface RepositoryListing {
  skills: RepositorySkill[];
  plugins: { name: string; description: string }[];
}

export interface UpdateCheckEntry {
  name: string;
  status: "update" | "modified" | "missing" | "untracked" | "unavailable" | "current";
  updateAvailable?: boolean;
  reason?: string;
}

export interface UpdateCheck {
  status: "current" | "updates" | "unavailable";
  entries: UpdateCheckEntry[];
  diagnostics?: string;
}
