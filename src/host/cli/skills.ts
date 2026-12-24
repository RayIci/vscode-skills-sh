import { isAbsolute } from "node:path";
import type {
  AgentInfo, InstalledSkill, InstallOutcome, InstallRequest, LockEntry, RepositoryListing,
  Scope, Tracking, UpdateCheck, UpdateCheckEntry,
} from "../../shared/contracts";
import { sanitizeInstallName } from "../../shared/skill-identity";
import { getTrackingPath, readTrackingFile } from "./locks";
import {
  cleanDiagnostic, cleanTerminalOutput, isRecord, nonempty, nullableString,
  type CommandOptions, type CommandResult, type SkillsRunner,
} from "./runner";

export interface SkillsCliOptions {
  runner: SkillsRunner;
  resolveWorkspace(folderUri: string): string | Promise<string>;
  globalCwd?: string;
}

function cliScope(scope: Scope) {
  return scope.kind === "global" ? "global" : "project";
}

function sourceArgument(source: string) {
  const [remote, ...fragments] = source.split("#");
  if (source.length > 2_048 || /[\s\x00-\x1f\x7f\\]/u.test(source) || !remote
    || fragments.length > 1 || fragments.some((fragment) => !fragment || fragment.includes("@"))) {
    throw new Error("Enter a Git repository source without an embedded skill selector.");
  }
  const shorthand = /^(?:(?:github|gitlab):)?[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?$/u;
  const scp = /^[\w.-]+@[\w.-]+:[\w./~%-]+$/u;
  if (!remote.startsWith(".") && !remote.startsWith("-") && (shorthand.test(remote) || scp.test(remote))) return;
  try {
    const url = new URL(remote);
    if (["https:", "http:", "ssh:", "git:"].includes(url.protocol) && url.hostname && url.pathname.length > 1
      && !url.search && !url.password && (!url.username || url.protocol === "ssh" && /^[a-z0-9_.-]+$/i.test(url.username))
      && !url.pathname.includes("@")) return;
  } catch {
    // Give unsupported repository inputs the same error.
  }
  throw new Error("Enter a supported Git repository source.");
}

function validateSkillName(name: string) {
  if (!nonempty(name) || name !== name.trim() || name.length > 255 || name.startsWith("-") || /[*\x00-\x1f\x7f]/u.test(name)) {
    throw new Error("Choose an exact skill name.");
  }
}

function parseArray(output: string, label: string) {
  let rows: unknown;
  try {
    rows = JSON.parse(output);
  } catch {
    throw new Error(`The Skills CLI returned invalid ${label} JSON.`);
  }
  if (!Array.isArray(rows)) throw new Error(`The Skills CLI returned an invalid ${label}.`);
  return rows as unknown[];
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(nonempty);
}

export function findLockEntry(entries: Record<string, LockEntry>, name: string) {
  if (Object.hasOwn(entries, name)) return entries[name];
  const normalized = sanitizeInstallName(name);
  const matches = Object.keys(entries).filter((key) => sanitizeInstallName(key) === normalized);
  if (matches.length === 1 && matches[0]) return entries[matches[0]];
}

export function parseInventory(
  output: string, scope: Scope, supportedAgents: AgentInfo[], tracking?: Tracking,
): InstalledSkill[] {
  const idsByDisplayName = new Map<string, string[]>();
  for (const agent of supportedAgents) {
    const matches = idsByDisplayName.get(agent.displayName) ?? [];
    idsByDisplayName.set(agent.displayName, [...matches, agent.id]);
  }
  return parseArray(output, "inventory").map((row) => {
    if (!isRecord(row) || !nonempty(row.name) || row.scope !== cliScope(scope)
      || !nullableString(row.path) || !strings(row.agents) || !nullableString(row.source)
      || !nullableString(row.sourceUrl) || !nullableString(row.sourceType) || !nullableString(row.renamedFrom)
      || row.status !== "tracked" && row.status !== "modified" && row.status !== "missing" && row.status !== "untracked"
      || (row.status === "missing" ? row.path !== null : !row.path || !isAbsolute(row.path))) {
      throw new Error("The Skills CLI returned incomplete or invalid inventory.");
    }
    const installed: InstalledSkill = {
      name: row.name,
      scope,
      path: row.path,
      agents: row.agents,
      agentIds: row.agents.flatMap((name) => {
        const ids = idsByDisplayName.get(name);
        return ids?.length === 1 ? ids : [];
      }),
      source: row.source,
      sourceUrl: row.sourceUrl,
      sourceType: row.sourceType,
      renamedFrom: row.renamedFrom,
      status: row.status,
    };
    const lockEntry = tracking && findLockEntry(tracking.entries, row.name);
    if (lockEntry) installed.lockEntry = lockEntry;
    return installed;
  });
}

export function parseRepositoryListing(output: string): RepositoryListing {
  const lines = cleanTerminalOutput(output).split("\n");
  // The bundled CLI uses alternate guide symbols on some Windows hosts.
  const start = lines.findIndex((line) => /^[◇o]  Available Skills$/.test(line.trim()));
  const end = lines.findIndex((line, index) => index > start && /^[└—]  Use --skill <name> to install specific skills$/.test(line.trim()));
  const result: RepositoryListing = { skills: [], plugins: [] };
  if (start < 0 || end < 0) throw new Error("The Skills CLI returned an incomplete repository listing.");

  let pluginName: string | undefined;
  let skill: RepositoryListing["skills"][number] | undefined;
  for (const line of lines.slice(start + 1, end)) {
    const name = /^[│|]    (\S.*)$/.exec(line)?.[1]?.trim();
    const description = /^[│|]      (.*)$/.exec(line)?.[1]?.trim();
    if (name) {
      skill = { name, description: "", ...(pluginName ? { pluginName } : {}) };
      result.skills.push(skill);
    } else if (skill && description) {
      skill.description += skill.description ? `\n${description}` : description;
    } else if (line.trim() && !/^[│|]/.test(line)) {
      const label = line.trim();
      pluginName = label === "General" ? undefined : label;
      if (pluginName) result.plugins.push({ name: pluginName, description: "" });
      skill = undefined;
    }
  }
  const names = new Set(result.skills.map((item) => item.name));
  if (!result.skills.length || result.skills.some((item) => !item.description) || names.size !== result.skills.length) {
    throw new Error("The Skills CLI returned an incomplete repository listing.");
  }
  return result;
}

function parseInstallOutcomes(output: string, request: InstallRequest): InstallOutcome[] {
  const rows = new Map<string, InstallOutcome>();
  const requested = new Set(request.skillNames);
  const reported = parseArray(output, "installation result");
  const [first] = reported;
  if (reported.length === 1 && isRecord(first) && first.name === undefined && first.status === "failed" && nonempty(first.error)) {
    const reason = cleanDiagnostic(first.error);
    return request.skillNames.map((name) => ({ name, scope: request.scope, status: "failed", reason }));
  }
  for (const row of reported) {
    if (!isRecord(row) || !nonempty(row.name) || rows.has(row.name) || !requested.has(row.name)) {
      throw new Error("The Skills CLI returned a result for an unexpected skill.");
    }
    const base = { name: row.name, scope: request.scope };
    if (row.status === "installed" && row.scope === cliScope(request.scope)
      && nonempty(row.path) && isAbsolute(row.path) && strings(row.agents) && nullableString(row.hash) && nonempty(row.source)) {
      rows.set(row.name, { ...base, status: "installed", path: row.path, agents: row.agents, hash: row.hash ?? undefined, source: row.source });
      continue;
    }
    if (row.status === "skipped" && nonempty(row.reason)) {
      rows.set(row.name, { ...base, status: "skipped", reason: cleanDiagnostic(row.reason) });
      continue;
    }
    if (row.status === "failed" && nonempty(row.error)) {
      rows.set(row.name, { ...base, status: "failed", reason: cleanDiagnostic(row.error) });
      continue;
    }
    throw new Error("The Skills CLI returned an incomplete installation result.");
  }
  return request.skillNames.map((name): InstallOutcome => rows.get(name) ?? {
    name, scope: request.scope, status: "failed", reason: "The Skills CLI did not report an outcome for this skill.",
  });
}

function checkUnavailable(lines: string[], inventory: InstalledSkill[]) {
  const blocked = new Map<string, string>();
  let inDetails = false;
  for (const line of lines) {
    if (/cannot be (?:checked|updated) automatically:|cannot be updated automatically \(|appear to have been deleted upstream:|Multiple current paths match these skills/.test(line)) {
      inDetails = true;
    } else if (inDetails && line.startsWith("• ")) {
      const details = line.slice(2);
      for (const { name } of inventory) {
        if (details === name || details.startsWith(`${name} (`) || details.startsWith(`${name}, `)
          || details.includes(`, ${name}, `) || details.includes(`, ${name} (`)) {
          blocked.set(name, "The Skills CLI could not check this upstream skill automatically.");
        }
      }
    } else if (line && !line.startsWith("To update:") && !line.startsWith("To refresh:")) {
      inDetails = false;
    }
    const removed = /^✗ (.+) is no longer in this download$/.exec(line)?.[1];
    if (removed) blocked.set(removed, "The Skills CLI could not find this skill upstream.");
  }
  return blocked;
}

export function parseCheckOutput(result: CommandResult, inventory: InstalledSkill[]): UpdateCheck {
  const output = cleanTerminalOutput(result.stdout);
  const lines = output.split("\n").map((line) => line.trim());
  const updates = new Set(lines.map((line) => /^↑ (.+) has an update$/.exec(line)?.[1]).filter(nonempty));
  const modified = new Set(lines.map((line) => /^✎ (.+) has local changes$/.exec(line)?.[1]).filter(nonempty));
  const names = new Set(inventory.map(({ name }) => name));
  const updateCount = Number(lines.find((line) => /^(\d+) skill\(s\) can be updated;/.test(line))?.split(" ")[0] ?? 0);
  const knownSummary = lines.some((line) => /^(?:✓ All (?:global|project) skills are up to date|No (?:project skills to update|global skills to check|global skills tracked in lock file|project skills can be updated in place)\.?|\d+ (?:project skill\(s\) already up to date|(?:project )?skill\(s\) cannot be (?:checked|updated) automatically))/.test(line));
  const failed = result.exitCode !== 0 && result.exitCode !== 1
    || result.exitCode === 1 && !updates.size && !modified.size
    || (updates.size > 0 && updateCount !== updates.size)
    || [...updates, ...modified].some((name) => !names.has(name))
    || !knownSummary && !updates.size && !modified.size
    || lines.some((line) => /^✗ Failed to check|^Failed to update /.test(line));
  const blocked = checkUnavailable(lines, inventory);

  const entries = inventory.map((item): UpdateCheckEntry => {
    const { name, status, lockEntry } = item;
    const updateAvailable = updates.has(name);
    if (status === "untracked") return { name, status };
    if (status === "missing" || status === "modified" || modified.has(name)) {
      return { name, status: status === "missing" ? "missing" : "modified", updateAvailable };
    }
    if (updateAvailable) return { name, status: "update" };
    const reason = blocked.get(name)
      ?? (failed ? "The Skills CLI did not finish checking for updates."
        : !lockEntry || lockEntry.sourceType === "local" || lockEntry.sourceType === "node_modules"
          ? "This skill has no tracked upstream version."
          : undefined);
    if (reason) return { name, status: "unavailable", reason };
    return { name, status: "current" };
  });
  const diagnostics = [cleanDiagnostic(output).trim(), cleanDiagnostic(result.stderr).trim()].filter(Boolean).join("\n");
  if (failed) return { status: "unavailable", entries, diagnostics };
  return { status: updates.size ? "updates" : "current", entries };
}

function readableDiagnostic(result: CommandResult) {
  return cleanDiagnostic(result.stderr || result.stdout).trim().split("\n")
    .map((line) => line.trim()).filter((line) => /error|failed|\[SKILLS_/i.test(line)).slice(-2).join("\n");
}

export function createSkillsCli({ runner, resolveWorkspace, globalCwd = runner.home }: SkillsCliOptions) {
  async function resolveScope(scope: Scope) {
    const cwd = scope.kind === "global" ? globalCwd : await resolveWorkspace(scope.folderUri);
    if (!isAbsolute(cwd)) throw new Error("Select an available local workspace folder.");
    return cwd;
  }

  function trackingLocation(scope: Scope, cwd: string) {
    return getTrackingPath(scope, cwd, runner.home, runner.environment.XDG_STATE_HOME);
  }

  async function getTracking(scope: Scope) {
    const path = trackingLocation(scope, await resolveScope(scope));
    return readTrackingFile(path, scope);
  }

  async function validateAgents(ids: readonly string[], scope: Scope, signal?: AbortSignal) {
    if (!ids.length || ids.some((id) => !/^[a-z0-9][a-z0-9-]*$/u.test(id) || id === "all")) {
      throw new Error("Choose one or more exact agent IDs.");
    }
    const supported = await runner.getSupportedAgents(signal);
    for (const id of ids) {
      const agent = supported.find((entry) => entry.id === id);
      if (!agent || scope.kind === "global" && !agent.globalPath) {
        throw new Error(`Agent “${id}” is unavailable for this destination.`);
      }
    }
  }

  async function listInstalledAt(scope: Scope, cwd: string, signal?: AbortSignal) {
    const supported = await runner.getSupportedAgents(signal);
    const result = await runner.runSkills(["list", "--json", ...(scope.kind === "global" ? ["--global"] : [])], { cwd, signal });
    if (result.exitCode !== 0) throw new Error(readableDiagnostic(result) || "The Skills CLI inventory is unavailable.");
    const tracking = await readTrackingFile(trackingLocation(scope, cwd), scope);
    const installed = parseInventory(result.stdout, scope, supported, tracking);
    if (!installed.length && tracking.status === "unavailable") {
      throw new Error(tracking.reason ?? "The Skills CLI inventory is unavailable.");
    }
    return installed;
  }

  async function runMutation(scope: Scope, args: string[], signal?: AbortSignal) {
    const result = await runner.runSkills(args, { cwd: await resolveScope(scope), signal });
    return { ...result, stdout: cleanDiagnostic(result.stdout) };
  }

  return {
    resolveScope,
    trackingPath: async (scope: Scope) => trackingLocation(scope, await resolveScope(scope)),
    readTracking: getTracking,
    getSupportedAgents: (signal?: AbortSignal) => runner.getSupportedAgents(signal),
    async getDetectedAgents(scope: Scope, signal?: AbortSignal) {
      return runner.getDetectedAgents({ cwd: await resolveScope(scope), signal });
    },
    async listRepository(source: string, options: CommandOptions = {}) {
      sourceArgument(source);
      const result = await runner.runSkills(["add", source, "--list"], { cwd: globalCwd, ...options });
      if (result.exitCode !== 0) {
        const noValidSkills = /^(?:[└—] +)?\[SKILLS_NO_VALID_SKILLS\] No valid skills found\./m;
        if (result.exitCode === 1 && noValidSkills.test(cleanTerminalOutput(result.stdout))) {
          return { skills: [], plugins: [] };
        }
        throw new Error(readableDiagnostic(result) || "The Skills CLI could not list this repository.");
      }
      return parseRepositoryListing(result.stdout);
    },
    async listInstalled(scope: Scope, signal?: AbortSignal) {
      return listInstalledAt(scope, await resolveScope(scope), signal);
    },
    async check(scope: Scope, signal?: AbortSignal): Promise<UpdateCheck> {
      try {
        const cwd = await resolveScope(scope);
        const installed = await listInstalledAt(scope, cwd, signal);
        return parseCheckOutput(await runner.runSkills(["check", `--${cliScope(scope)}`], { cwd, signal }), installed);
      } catch (error) {
        signal?.throwIfAborted();
        return { status: "unavailable", entries: [], diagnostics: error instanceof Error ? error.message : "Could not check for skill updates." };
      }
    },
    async add(request: InstallRequest, signal?: AbortSignal) {
      sourceArgument(request.source);
      if (!request.skillNames.length || new Set(request.skillNames.map((name) => name.toLowerCase())).size !== request.skillNames.length) {
        throw new Error("Choose one or more distinct skill names.");
      }
      request.skillNames.forEach(validateSkillName);
      await validateAgents(request.agentIds, request.scope, signal);
      const cwd = await resolveScope(request.scope);
      const result = await runner.runSkills([
        "add", request.source, "--skill", ...request.skillNames, "--agent", ...request.agentIds, "--json", "--yes",
        ...(request.scope.kind === "global" ? ["--global"] : []),
      ], { cwd, signal });
      let outcomes: InstallOutcome[];
      try {
        outcomes = parseInstallOutcomes(result.stdout, request);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Could not read the installation result.";
        outcomes = request.skillNames.map((name) => ({ name, scope: request.scope, status: "failed", reason }));
      }
      if (outcomes.some((outcome) => outcome.status === "installed")) {
        const tracking = await readTrackingFile(trackingLocation(request.scope, cwd), request.scope);
        outcomes = outcomes.map((outcome) => {
          if (outcome.status !== "installed") return outcome;
          const entry = findLockEntry(tracking.entries, outcome.name);
          if (entry && (!outcome.hash || entry.hash === outcome.hash)) return outcome;
          return { ...outcome, status: "tracking-failed", reason: tracking.reason ?? "The Skills CLI did not record this installation." };
        });
      }
      return { ...result, outcomes };
    },
    async update(scope: Scope, name: string, signal?: AbortSignal) {
      validateSkillName(name);
      return runMutation(scope, ["update", `--${cliScope(scope)}`, "--yes", name], signal);
    },
    async remove(scope: Scope, name: string, agentIds?: readonly string[], signal?: AbortSignal) {
      validateSkillName(name);
      if (agentIds) await validateAgents(agentIds, scope, signal);
      return runMutation(scope, [
        "remove", name, "--yes", ...(scope.kind === "global" ? ["--global"] : []),
        ...(agentIds ? ["--agent", ...agentIds] : []),
      ], signal);
    },
  };
}

export type SkillsCli = ReturnType<typeof createSkillsCli>;
