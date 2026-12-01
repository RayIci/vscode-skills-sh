import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readlink, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  AgentInfo, InstalledSkill, InstallOutcome, Scope, SkillRef, Tracking, UpdateCheck,
} from "../shared/contracts";
import { matchesSkillPath, sanitizeInstallName } from "../shared/skill-identity";
import { findLockEntry, type SkillsCli } from "./cli/skills";
import type { CommandResult } from "./cli/runner";
import { canonicalPath, withMutationLock } from "./mutation-lock";

type OperationsCli = Pick<SkillsCli, "resolveScope" | "trackingPath" | "listInstalled" | "readTracking" | "check"
  | "getSupportedAgents" | "getDetectedAgents" | "listRepository" | "add" | "update" | "remove">;

export interface AgentTarget extends AgentInfo {
  path: string | null;
  sharedWith: string[];
}

export interface InstallConflict {
  skill: SkillRef;
  installedSource: string | null;
  reason?: "different-source" | "modified";
}

interface InstallSelection {
  scope: Scope;
  skills: readonly SkillRef[];
  agentIds: readonly string[];
  acceptReplacements?: boolean;
}

export interface InstallReview {
  id: string;
  scope: Scope;
  skills: SkillRef[];
  agentIds: string[];
  targets: AgentTarget[];
  conflicts: InstallConflict[];
  commands: string[];
}

export type UpdatePreviewContent =
  | { status: "available"; revision: string; before: string | null; after: string | null; added: string[]; changed: string[]; removed: string[]; unavailable?: string[] }
  | { status: "unavailable"; reason: string };

export interface UpdateReview {
  id: string;
  scope: Scope;
  install: InstalledSkill;
  comparison: UpdatePreviewContent;
}

export interface RemoveReview {
  id: string;
  scope: Scope;
  install: InstalledSkill;
  requestedAgentIds: string[];
  agentIds?: string[];
  removedAgentIds: string[];
  retainedAgentIds: string[];
  effective: "installation" | "agents";
  reason?: string;
}

export interface MutationOutcome {
  scope: Scope;
  name: string;
  status: "updated" | "removed" | "skipped" | "failed" | "tracking-failed";
  reason?: string;
}

interface Options {
  cli: OperationsCli;
  lockDirectory: string;
  sourceIdentity?: (source: string) => string | undefined;
  previewUpdate?: (install: InstalledSkill) => Promise<UpdatePreviewContent>;
  onInventory?: (scope: Scope, inventory: InstalledSkill[]) => void;
}

interface ScopeContext {
  cwd: string;
  trackingPath: string;
}

interface InventorySnapshot {
  inventory: InstalledSkill[];
  tracking: Tracking;
}

type PendingReview =
  | { kind: "install"; view: InstallReview; context: ScopeContext; state: string[]; accepted: boolean }
  | { kind: "update"; view: UpdateReview; context: ScopeContext; state: string }
  | { kind: "remove"; view: RemoveReview; context: ScopeContext; state: string; targets: AgentTarget[] };

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The Skills CLI operation failed.";
const staleReview = () => new Error("The reviewed installation or destination changed. Open a fresh review and try again.");
const missingFile = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
const unique = (entries: readonly string[]) => [...new Set(entries)];

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function lookup(inventory: InstalledSkill[], name: string): InstalledSkill | undefined {
  return inventory.find((row) => row.name === name)
    ?? inventory.find((row) => sanitizeInstallName(row.name) === sanitizeInstallName(name));
}

function liveInstall(row?: InstalledSkill): row is InstalledSkill & { path: string } {
  return !!row?.path && row.status !== "missing";
}

function scopeIsShared(scope: Scope, agent: AgentInfo): boolean {
  return scope.kind === "global" ? agent.sharesGlobalDirectory : agent.sharesProjectDirectory;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (missingFile(error)) return false;
    throw error;
  }
}

function sourceOf(row: InstalledSkill): string | null {
  return row.lockEntry?.sourceUrl ?? row.sourceUrl ?? row.lockEntry?.source ?? row.source;
}

function publicSource(source: string): string {
  if (/^https?:\/\//i.test(source)) {
    return source.replace(/^(https?:\/\/)[^/?#]*@/i, "$1").replace(/\?[^#]*(?=#|$)/, "");
  }
  return source.replace(/^(ssh:\/\/[^:/?#]+):[^/?#]*@/i, "$1@");
}

function fallbackSourceId(source: string): string {
  const github = /^(?:(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:))?([\w.-]+)\/([\w.-]+)$/i.exec(source.replace(/\/$/, "").replace(/\.git$/, ""));
  return github ? `${github[1]}/${github[2]}`.toLowerCase() : source;
}

function quoteArgument(argument: string): string {
  return /^[a-zA-Z0-9._:/@+-]+$/.test(argument) ? argument : "'" + argument.replaceAll("'", "'\\''") + "'";
}

function commandsFor(selection: InstallSelection): string[] {
  const sources = new Map<string, string[]>();
  for (const skill of selection.skills) {
    const names = sources.get(skill.source) ?? [];
    names.push(skill.name);
    sources.set(skill.source, names);
  }
  const scope = selection.scope.kind === "global" ? ["--global"] : [];
  return [...sources].map(([source, names]) => ["npx", "skills@1.9.1", "add", source, "--skill", ...names,
    "--agent", ...selection.agentIds, ...scope, "--yes"].map(quoteArgument).join(" "));
}

async function fingerprint(row?: InstalledSkill, targets: readonly AgentTarget[] = []): Promise<string> {
  if (!row) return "";
  const hash = createHash("sha256");
  hash.update(JSON.stringify([row.name, row.path, row.source, row.sourceUrl, row.status, row.lockEntry, [...row.agentIds].sort()]));
  if (!liveInstall(row)) return hash.digest("hex");

  async function visit(absolute: string, relative: string): Promise<void> {
    const info = await lstat(absolute).catch((error) => {
      if (missingFile(error)) return null;
      throw error;
    });
    if (!info) {
      hash.update(JSON.stringify(["missing", relative]));
    } else if (info.isSymbolicLink()) {
      hash.update(JSON.stringify(["link", relative, await readlink(absolute)]));
    } else if (info.isDirectory()) {
      hash.update(JSON.stringify(["directory", relative]));
      for (const name of (await readdir(absolute)).sort()) {
        await visit(join(absolute, name), join(relative, name));
      }
    } else if (info.isFile()) {
      const file = createHash("sha256");
      for await (const chunk of createReadStream(absolute)) file.update(chunk);
      hash.update(JSON.stringify(["file", relative, info.mode, file.digest("hex")]));
    }
  }

  const name = sanitizeInstallName(row.name);
  const root = await realpath(row.path);
  const paths = new Set([root]);
  for (const target of targets) {
    if (target.path) paths.add(join(target.path, name));
    if (row.scope.kind === "global" && target.declaredGlobalPath) paths.add(join(target.declaredGlobalPath, name));
  }
  for (const path of [...paths].sort()) await visit(path, path);
  return hash.digest("hex");
}

function installOutcome(scope: Scope, name: string, status: InstallOutcome["status"], reason?: string): InstallOutcome {
  return { scope, name, status, ...(reason ? { reason } : {}) };
}

export class Operations {
  private readonly reviews = new Map<string, PendingReview>();
  private readonly cli: OperationsCli;

  constructor(private readonly options: Options) {
    this.cli = options.cli;
  }

  private async context(scope: Scope): Promise<ScopeContext> {
    const [cwd, trackingPath] = await Promise.all([
      this.cli.resolveScope(scope).then(canonicalPath),
      this.cli.trackingPath(scope).then(canonicalPath),
    ]);
    return { cwd, trackingPath };
  }

  private async snapshot(scope: Scope): Promise<InventorySnapshot> {
    const [rows, tracking] = await Promise.all([this.cli.listInstalled(scope), this.cli.readTracking(scope)]);
    const inventory = rows.map((row) => {
      const { lockEntry: _, ...base } = row;
      const entry = findLockEntry(tracking.entries, row.name);
      const redacted = {
        ...base,
        source: base.source === null ? null : publicSource(base.source),
        sourceUrl: base.sourceUrl === null ? null : publicSource(base.sourceUrl),
      };
      if (!entry) return redacted;
      return {
        ...redacted,
        lockEntry: {
          ...entry,
          source: publicSource(entry.source),
          ...(entry.sourceUrl ? { sourceUrl: publicSource(entry.sourceUrl) } : {}),
        },
      };
    });
    return { inventory, tracking };
  }

  async getInventory(scope: Scope): Promise<InstalledSkill[]> {
    return (await this.snapshot(scope)).inventory;
  }

  checkUpdates(scope: Scope): Promise<UpdateCheck> {
    return this.cli.check(scope);
  }

  async getAgentTargets(scope: Scope): Promise<AgentTarget[]> {
    const [cwd, agents] = await Promise.all([this.cli.resolveScope(scope), this.cli.getSupportedAgents()]);
    const targets = await Promise.all(agents.map(async (agent) => {
      const path = scope.kind === "global" ? agent.globalPath : resolve(cwd, agent.projectPath);
      return { ...agent, path: path === null ? null : await canonicalPath(path) };
    }));
    return targets.map((agent) => ({
      ...agent,
      sharedWith: agent.path === null ? [] : targets.filter((other) => other.id !== agent.id && other.path === agent.path).map(({ id }) => id),
    }));
  }

  private selectedTargets(targets: AgentTarget[], ids: readonly string[]): AgentTarget[] {
    if (ids.length === 0) throw new Error("Choose at least one agent for this installation.");
    return unique(ids).map((id) => {
      const agent = targets.find((target) => target.id === id);
      if (!agent?.path) throw new Error(`The agent "${id}" is unavailable in this destination.`);
      return agent;
    });
  }

  private isSameSource(skill: SkillRef, row: InstalledSkill): boolean {
    const installedSource = sourceOf(row);
    if (!installedSource) return false;
    const resolveIdentity = (source: string) => {
      try {
        return this.options.sourceIdentity ? this.options.sourceIdentity(source) : fallbackSourceId(source);
      } catch {
        return undefined;
      }
    };
    const installedId = resolveIdentity(installedSource);
    const requestedId = resolveIdentity(skill.source);
    return !!installedId && (installedId === skill.sourceId || installedId === requestedId)
      && (row.lockEntry?.ref ?? null) === (skill.ref ?? null) && (!row.renamedFrom || row.renamedFrom === skill.name)
      && matchesSkillPath(skill.path, row.lockEntry?.skillPath);
  }

  private conflicts(skills: readonly SkillRef[], inventory: InstalledSkill[]): InstallConflict[] {
    return skills.flatMap<InstallConflict>((skill) => {
      const installed = lookup(inventory, skill.name);
      if (!liveInstall(installed)) return [];
      if (!this.isSameSource(skill, installed)) return [{ skill, installedSource: sourceOf(installed), reason: "different-source" as const }];
      return installed.status === "modified" ? [{ skill, installedSource: sourceOf(installed), reason: "modified" as const }] : [];
    });
  }

  async getInstallConflicts(scope: Scope, skills: readonly SkillRef[]): Promise<InstallConflict[]> {
    return this.conflicts(skills, await this.getInventory(scope));
  }

  private store<R extends PendingReview>(review: R): R["view"] {
    this.reviews.set(review.view.id, review);
    if (this.reviews.size > 100) {
      const oldest = this.reviews.keys().next().value;
      if (oldest) this.reviews.delete(oldest);
    }
    return structuredClone(review.view);
  }

  private take<K extends PendingReview["kind"]>(kind: K, id: string): Extract<PendingReview, { kind: K }> {
    const review = this.reviews.get(id);
    if (!review || review.kind !== kind) throw new Error("This review has expired. Open it again and try again.");
    this.reviews.delete(id);
    return review as Extract<PendingReview, { kind: K }>;
  }

  private async mutate<T>(review: PendingReview, run: (context: ScopeContext) => Promise<T>): Promise<T> {
    const scope = review.view.scope;
    return withMutationLock(this.options.lockDirectory, review.context.trackingPath, async () => {
      const now = await this.context(scope);
      if (!same(review.context, now)) throw staleReview();
      return run(now);
    });
  }

  private async refresh(scope: Scope): Promise<InventorySnapshot> {
    const snapshot = await this.snapshot(scope);
    this.options.onInventory?.(scope, snapshot.inventory);
    return snapshot;
  }

  async reviewInstall(selection: InstallSelection): Promise<InstallReview> {
    if (!selection.skills.length) throw new Error("Choose at least one skill to install.");
    if (new Set(selection.skills.map((skill) => sanitizeInstallName(skill.name))).size !== selection.skills.length) {
      throw new Error("Choose one source for each install name.");
    }
    const scope = structuredClone(selection.scope);
    const skills = selection.skills.map((skill) => ({ ...skill }));
    const agentIds = unique(selection.agentIds);
    const [context, agents, inventory] = await Promise.all([this.context(scope), this.getAgentTargets(scope), this.getInventory(scope)]);
    const targets = this.selectedTargets(agents, agentIds);
    const conflicts = this.conflicts(skills, inventory);
    const view = { id: randomUUID(), scope, skills, agentIds, targets, conflicts, commands: commandsFor({ scope, skills, agentIds }) };
    const state = await Promise.all(skills.map((skill) => fingerprint(lookup(inventory, skill.name), targets)));
    return this.store({ kind: "install", view, context, state, accepted: !!selection.acceptReplacements });
  }

  async confirmInstall(reviewId: string, acceptReplacements = false): Promise<InstallOutcome[]> {
    const review = this.take("install", reviewId);
    const { scope, skills, agentIds, conflicts, targets } = review.view;
    const accepted = review.accepted || acceptReplacements;
    if (conflicts.length && !accepted) throw new Error("Review and confirm replacement of the existing installation.");
    return this.mutate(review, async (context) => {
      const [snapshot, agents] = await Promise.all([this.snapshot(scope), this.getAgentTargets(scope)]);
      const state = await Promise.all(skills.map((skill) => fingerprint(lookup(snapshot.inventory, skill.name), targets)));
      if (!same(state, review.state) || !same(targets, this.selectedTargets(agents, agentIds))) throw staleReview();
      const outcomes: InstallOutcome[] = [];
      let current = snapshot;
      for (const [index, skill] of skills.entries()) {
        const installed = lookup(current.inventory, skill.name);
        const observed = new Set(agents.filter((agent) => installed?.agentIds.includes(agent.id)).map(({ path }) => path));
        const alreadyPresent = liveInstall(installed) && installed.status === "tracked" && !!installed.lockEntry
          && this.isSameSource(skill, installed) && targets.every((target) =>
            observed.has(target.path) || (scopeIsShared(scope, target) && target.path === resolve(installed.path, "..")));
        if (alreadyPresent) {
          outcomes.push(installOutcome(scope, skill.name, "skipped", "Already installed for the selected targets."));
          continue;
        }
        try {
          const listed = await this.cli.listRepository(skill.source, { cwd: context.cwd });
          const matches = listed.skills.filter(({ name }) => name.toLowerCase() === skill.name.toLowerCase());
          if (matches.length !== 1 || matches[0]?.name !== skill.name) {
            const reason = matches.length > 1
              ? "More than one upstream skill matches the reviewed name. Choose a narrower repository source."
              : "The selected skill is no longer available from this source. Refresh the review.";
            outcomes.push(installOutcome(scope, skill.name, "failed", reason));
            continue;
          }
        } catch (error) {
          outcomes.push(installOutcome(scope, skill.name, "failed", errorMessage(error)));
          continue;
        }
        try {
          const latest = lookup(await this.getInventory(scope), skill.name);
          if (await fingerprint(latest, targets) !== review.state[index] || !same(context, await this.context(scope))) {
            throw staleReview();
          }
        } catch (error) {
          outcomes.push(installOutcome(scope, skill.name, "failed", errorMessage(error)));
          continue;
        }
        let result: Awaited<ReturnType<OperationsCli["add"]>> | undefined;
        let commandError: string | undefined;
        try {
          result = await this.cli.add({ scope, source: skill.source, skillNames: [skill.name], agentIds, acknowledgeReplacement: accepted });
        } catch (error) {
          commandError = errorMessage(error);
        }
        try {
          current = await this.refresh(scope);
        } catch (error) {
          outcomes.push(installOutcome(scope, skill.name, "failed", `Could not verify the installation. ${errorMessage(error)}`));
          // Stop before attempting more changes when the current destination cannot be verified.
          outcomes.push(...skills.slice(outcomes.length).map((pending) =>
            installOutcome(scope, pending.name, "failed", "The destination inventory needs to be refreshed before this item can be installed.")));
          break;
        }
        outcomes.push(this.reconcileInstall(scope, skill, targets, agents, current, result, commandError, installed));
      }
      return outcomes;
    });
  }

  private reconcileInstall(
    scope: Scope,
    skill: SkillRef,
    targets: AgentTarget[],
    agents: AgentTarget[],
    current: InventorySnapshot,
    result?: Awaited<ReturnType<OperationsCli["add"]>>,
    commandError?: string,
    before?: InstalledSkill,
  ): InstallOutcome {
    const reported = result?.outcomes.find(({ name }) => name === skill.name);
    const installed = lookup(current.inventory, skill.name);
    if (reported?.status === "skipped" && !liveInstall(installed)) {
      return installOutcome(scope, skill.name, "failed", reported.reason ?? "The selected skill could not be found. Refresh the review.");
    }
    const reportedWrite = reported?.status === "installed" || reported?.status === "tracking-failed";
    if (!liveInstall(installed) || (!reportedWrite && (commandError || result?.exitCode !== 0))) {
      return installOutcome(scope, skill.name, "failed", commandError ?? reported?.reason ?? "The selected skill was not confirmed in the destination inventory.");
    }
    if (!installed.lockEntry || current.tracking.status !== "available" || installed.status === "modified" || reported?.status === "tracking-failed") {
      return installOutcome(scope, skill.name, "tracking-failed", "Skill files are present, but tracking could not be confirmed. Review the destination lockfile and retry.");
    }
    if (!this.isSameSource(skill, installed)) {
      const reason = before ? "The destination still reports the previous source." : "The lock entry does not match the reviewed source.";
      return installOutcome(scope, skill.name, "failed", reason);
    }
    const observed = new Set(agents.filter((agent) => installed.agentIds.includes(agent.id) ||
      (reported?.status === "installed" && reported.agents?.some((id) => id === agent.id || id === agent.displayName)))
      .map(({ path }) => path));
    if (!targets.every(({ path }) => observed.has(path))) {
      return installOutcome(scope, skill.name, "failed", "The skill is present, but the CLI did not confirm every selected agent target.");
    }
    return {
      ...installOutcome(scope, skill.name, "installed"),
      path: installed.path,
      agents: installed.agents,
      source: skill.source,
      hash: installed.lockEntry.hash ?? reported?.hash,
    };
  }

  async previewUpdate(scope: Scope, name: string): Promise<UpdateReview> {
    const [context, inventory] = await Promise.all([this.context(scope), this.getInventory(scope)]);
    const install = inventory.find((row) => row.name === name);
    if (!install?.lockEntry) throw new Error("This installation has no tracking entry to update.");
    const state = await fingerprint(install);
    let comparison: UpdatePreviewContent = { status: "unavailable", reason: "No update comparison could be produced from this source." };
    if (this.options.previewUpdate) {
      try {
        comparison = await this.options.previewUpdate(install);
      } catch (error) {
        comparison = { status: "unavailable", reason: errorMessage(error) };
      }
    }
    const view = { id: randomUUID(), scope: structuredClone(scope), install, comparison };
    return this.store({ kind: "update", view, context, state });
  }

  async applyUpdate(reviewId: string): Promise<MutationOutcome> {
    const review = this.take("update", reviewId);
    const { scope, install: { name } } = review.view;
    return this.mutate(review, async (context) => {
      const previous = (await this.getInventory(scope)).find((row) => row.name === name);
      if (await fingerprint(previous) !== review.state) throw staleReview();
      if (!same(context, await this.context(scope))) throw staleReview();
      return this.reconcileMutation(scope, name, () => this.cli.update(scope, name), async ({ inventory, tracking }) => {
        const after = inventory.find((row) => row.name === name);
        if (!liveInstall(after)) return { status: "failed", reason: "The installation was not found after updating." };
        if (!after.lockEntry || tracking.status !== "available") {
          return { status: "tracking-failed", reason: "Skill files are present, but tracking could not be confirmed. Review the destination lockfile and retry." };
        }
        if (after.status === "modified") return { status: "failed", reason: "The updated files do not match the tracking entry." };
        if (await fingerprint(after) === review.state) {
          const check = await this.checkUpdates(scope);
          const pending = check.entries.find((item) => item.name === name);
          return pending?.status === "update" || pending?.updateAvailable
            ? { status: "failed", reason: "The update is still available after the command finished." }
            : { status: "skipped", reason: "The command did not change the reviewed installation." };
        }
        return { status: "updated" };
      });
    });
  }

  private async removalTargets(install: InstalledSkill, requested: readonly string[], targets: AgentTarget[]) {
    const requestedAgentIds = unique(requested);
    const observed = targets.filter((target) => install.agentIds.includes(target.id) && target.path !== null);
    const selected = targets.filter((target) => requestedAgentIds.includes(target.id) && target.path !== null);
    if (requestedAgentIds.length !== selected.length) throw new Error("Choose agents available in this destination.");
    const cleanupPaths = new Set<string>();
    for (const target of selected) {
      if (target.path) cleanupPaths.add(target.path);
      if (install.scope.kind === "global" && target.declaredGlobalPath) cleanupPaths.add(await canonicalPath(target.declaredGlobalPath));
    }
    const shared = selected.some((target) => scopeIsShared(install.scope, target) ||
      targets.some((other) => other.path === target.path && scopeIsShared(install.scope, other)));
    const detected = new Set(selected.length ? await this.cli.getDetectedAgents(install.scope) : []);
    const name = sanitizeInstallName(install.name);
    const retained = (await Promise.all(observed.map(async (agent) =>
      detected.has(agent.id) && agent.path && !cleanupPaths.has(agent.path) && await exists(join(agent.path, name))
        ? agent : undefined))).filter((agent) => agent !== undefined);
    const removesObserved = selected.some((target) => target.path && observed.some((agent) => agent.path === target.path));
    const partial = selected.length > 0 && !shared && removesObserved && retained.length > 0;
    if (!partial) {
      return {
        requestedAgentIds,
        effective: "installation" as const,
        removedAgentIds: install.agentIds,
        retainedAgentIds: [],
        ...(requestedAgentIds.length ? { reason: "The Skills CLI cannot guarantee a separate retained copy for these agent targets." } : {}),
      };
    }
    return {
      requestedAgentIds,
      effective: "agents" as const,
      agentIds: requestedAgentIds,
      removedAgentIds: observed.filter((agent) => agent.path && cleanupPaths.has(agent.path)).map(({ id }) => id),
      retainedAgentIds: retained.map(({ id }) => id),
    };
  }

  async previewRemove(scope: Scope, name: string, agentIds: readonly string[] = []): Promise<RemoveReview> {
    const [context, inventory, targets] = await Promise.all([this.context(scope), this.getInventory(scope), this.getAgentTargets(scope)]);
    const install = inventory.find((row) => row.name === name);
    if (!install) throw new Error("This skill is no longer in the selected destination.");
    const [effective, state] = await Promise.all([this.removalTargets(install, agentIds, targets), fingerprint(install, targets)]);
    const view = { id: randomUUID(), scope: structuredClone(scope), install, ...effective };
    return this.store({ kind: "remove", view, context, state, targets });
  }

  async removeInstall(reviewId: string): Promise<MutationOutcome> {
    const review = this.take("remove", reviewId);
    const { scope, install: { name }, requestedAgentIds } = review.view;
    return this.mutate(review, async (context) => {
      const [before, targets] = await Promise.all([this.snapshot(scope), this.getAgentTargets(scope)]);
      const install = before.inventory.find((row) => row.name === name);
      if (!install || await fingerprint(install, targets) !== review.state || !same(targets, review.targets)) throw staleReview();
      const effective = await this.removalTargets(install, requestedAgentIds, targets);
      if (!same(review.view, { id: review.view.id, scope, install: review.view.install, ...effective })) throw staleReview();
      if (!same(context, await this.context(scope))) throw staleReview();
      return this.reconcileMutation(scope, name, () => this.cli.remove(scope, name, effective.agentIds), async ({ inventory, tracking }) => {
        const after = inventory.find((row) => row.name === name);
        if (effective.effective === "agents") {
          if (!liveInstall(after) || !effective.retainedAgentIds.some((id) => after.agentIds.includes(id))) {
            return { status: "failed", reason: "The remaining installation for the reviewed agents could not be confirmed." };
          }
          if (effective.removedAgentIds.some((id) => after.agentIds.includes(id))) {
            return { status: "failed", reason: "The skill is still present for an agent selected for removal." };
          }
          if (install.lockEntry && !after.lockEntry) return { status: "tracking-failed", reason: "Tracking for the retained installation could not be confirmed." };
          return { status: "removed" };
        }
        if (liveInstall(after)) return { status: "failed", reason: "The reviewed installation is still present." };
        if (install.path && await exists(install.path)) {
          return { status: "failed", reason: "Files remain at the reviewed installation path." };
        }
        if (findLockEntry(tracking.entries, name) || tracking.status === "unavailable") {
          return { status: "tracking-failed", reason: "Removal of the skill's tracking entry could not be confirmed." };
        }
        return { status: "removed" };
      });
    });
  }

  private async reconcileMutation(
    scope: Scope,
    name: string,
    run: () => Promise<CommandResult>,
    reconcile: (snapshot: InventorySnapshot) => Promise<Omit<MutationOutcome, "scope" | "name">>,
  ): Promise<MutationOutcome> {
    let operationError: string | undefined;
    try {
      if ((await run()).exitCode !== 0) operationError = "The Skills CLI reported a failure.";
    } catch (error) {
      operationError = errorMessage(error);
    }
    try {
      const result = await reconcile(await this.refresh(scope));
      if (operationError && result.status === "skipped") return { scope, name, status: "failed", reason: operationError };
      return { scope, name, ...result };
    } catch (error) {
      return { scope, name, status: "failed", reason: `Could not verify the result. ${errorMessage(error)}` };
    }
  }
}
