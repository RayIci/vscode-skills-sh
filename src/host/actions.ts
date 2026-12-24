import { join } from "node:path";
import { existsSync } from "node:fs";
import * as vscode from "vscode";
import type { InstalledSkill, Scope, SkillRef } from "../shared/contracts";
import { record, type RequestName } from "../shared/protocol";
import { MAX_INSTALL_SKILLS } from "../shared/skill-identity";
import { CatalogClient } from "./catalog";
import { createSkillsRunner } from "./cli/runner";
import { createSkillsCli } from "./cli/skills";
import { Collections } from "./collections";
import { Operations, type UpdatePreviewContent } from "./operations";
import type { PanelActions } from "./panel";
import type { OpenPreviewDocument } from "./preview-documents";
import { RecommendationsCatalog } from "./recommendations";
import {
  listInstalledFiles, parseRepositorySource, PreviewManager, readInstalledFile, readSkillSummary, resolveInstalledFile,
} from "./preview";
import { SavedStore, type SavedAction, type SavedEntry } from "./saved";

function text(value: unknown, limit = 255): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("The request contained an invalid selection.");
  }
  return value;
}

function id(value: unknown) {
  return text(value, 120);
}

function names(value: unknown, max: number, limit?: number): string[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("The request contained too many selections.");
  return value.map((entry) => text(entry, limit));
}

function localFolder(folderUri: string) {
  const folder = vscode.workspace.workspaceFolders?.find((candidate) =>
    candidate.uri.scheme === "file" && candidate.uri.toString() === folderUri);
  if (!folder) throw new Error("The selected workspace folder is no longer open.");
  return folder.uri.fsPath;
}

function scopeFrom(value: unknown): Scope {
  const input = record(value);
  if (input?.kind === "global") return { kind: "global" };
  if (input?.kind !== "workspace") throw new Error("Choose a workspace or global destination.");
  const folderUri = text(input.folderUri, 2_048);
  localFolder(folderUri);
  return { kind: "workspace", folderUri };
}

function repositoryArgument(parsed: ReturnType<typeof parseRepositorySource>) {
  if (!parsed.skillFilter) return parsed.source;
  const fragment = parsed.source.indexOf("#");
  if (fragment >= 0) return parsed.source.slice(0, parsed.source.indexOf("@", fragment));
  return parsed.source.slice(0, parsed.source.lastIndexOf("@"));
}

function skillFrom(value: unknown): SkillRef {
  const input = record(value);
  const source = parseRepositorySource(text(input?.source, 2_048));
  const name = text(input?.name);
  if (name.startsWith("-") || name.includes("*")) throw new Error("Choose an exact skill name.");
  const ref = source.ref ?? (input?.ref === undefined ? undefined : text(input.ref));
  const path = input?.path === undefined ? source.path : text(input.path, 1_024);
  const cliSource = ref && !source.ref
    ? parseRepositorySource(`${repositoryArgument(source).split("#")[0]}#${encodeURIComponent(ref)}`).source
    : repositoryArgument(source);
  return { source: cliSource, sourceId: source.sourceId, name, ref, path };
}

function repositoryFrom(value: unknown) {
  const source = parseRepositorySource(text(record(value)?.source, 2_048));
  return { source: repositoryArgument(source), sourceId: source.sourceId };
}

function repositoryBrowserUrl(parsed: ReturnType<typeof parseRepositorySource>) {
  if (/^https?:\/\//u.test(parsed.remote)) return parsed.remote.replace(/\.git$/u, "");
  const ssh = /^(?:ssh:\/\/)?git@(github\.com|gitlab\.com)[:/](.+)$/iu.exec(parsed.remote);
  if (ssh) return `https://${ssh[1]}/${ssh[2]?.replace(/\.git$/u, "")}`;
}

function entryFrom(value: unknown): SavedEntry {
  const entry = record(value);
  if (entry?.kind === "skill") return { kind: "skill", skill: skillFrom(entry.skill) };
  if (entry?.kind === "repository") return { kind: "repository", repository: repositoryFrom(entry.repository) };
  throw new Error("The collection entry could not be read.");
}

function savedAction(value: unknown): SavedAction {
  const action = record(value);
  const entries = () => {
    if (action?.entries === undefined) return undefined;
    if (!Array.isArray(action.entries)) throw new Error("The collection entries could not be read.");
    return action.entries.map(entryFrom);
  };
  switch (action?.type) {
    case "favorite.add":
    case "favorite.remove":
      return { type: action.type, skill: skillFrom(action.skill) };
    case "repository.add":
    case "repository.remove":
      return { type: action.type, repository: repositoryFrom(action.repository) };
    case "collection.create":
      return { type: action.type, name: text(action.name, 120), entries: entries() };
    case "collection.rename":
      return { type: action.type, id: id(action.id), name: text(action.name, 120), entries: entries() };
    case "collection.delete":
      return { type: action.type, id: id(action.id) };
    case "collection.entry.add":
    case "collection.entry.remove":
      return { type: action.type, id: id(action.id), entry: entryFrom(action.entry) };
    default:
      throw new Error("Unknown saved item action.");
  }
}

function requireWorkspaceTrust(scope: Scope) {
  if (scope.kind === "workspace" && !vscode.workspace.isTrusted) {
    throw new Error("Trust this workspace before managing its installed skills.");
  }
}

function inventorySourceId(item: InstalledSkill) {
  for (const source of [item.lockEntry?.sourceUrl, item.sourceUrl, item.lockEntry?.source, item.source]) {
    if (!source) continue;
    try { return parseRepositorySource(source).sourceId; } catch { /* Older records may only have a usable source name. */ }
  }
}

export function createPanelActions(
  context: vscode.ExtensionContext, catalog = new CatalogClient(), openPreviewDocument?: OpenPreviewDocument,
): PanelActions {
  const nodePath = vscode.workspace.getConfiguration("skillsManager").get<string>("nodePath")?.trim();
  const packaged = join(context.extensionPath, "dist", "runtime", "node_modules", "skills", "bin", "cli.mjs");
  const runner = createSkillsRunner({
    extensionPath: context.extensionPath, nodePath,
    ...(existsSync(packaged) ? { cliPath: packaged } : {}),
  });
  const cli = createSkillsCli({ runner, resolveWorkspace: (folderUri) => {
    const scope: Scope = { kind: "workspace", folderUri };
    requireWorkspaceTrust(scope);
    return localFolder(folderUri);
  } });
  const saved = new SavedStore(context.globalState);
  const recommendations = new RecommendationsCatalog(context.globalState);
  const previews = new PreviewManager();
  const operations = new Operations({
    cli,
    lockDirectory: join(context.globalStorageUri.fsPath, "cli-locks"),
    sourceIdentity: (source) => parseRepositorySource(source).sourceId,
    previewUpdate: compareUpdate,
  });
  const inventorySnapshots = new Map<string, InstalledSkill[]>();

  function inventoryKey(scope: Scope) {
    return scope.kind === "global" ? "global" : scope.folderUri;
  }

  const list = async (source: string, signal?: AbortSignal) => {
    const parsed = parseRepositorySource(source);
    const cliSource = repositoryArgument(parsed);
    const result = await cli.listRepository(cliSource, { signal });
    const skills = parsed.skillFilter
      ? result.skills.filter((skill) => skill.name.toLowerCase() === parsed.skillFilter?.toLowerCase())
      : result.skills;
    return {
      repository: { source: cliSource, sourceId: parsed.sourceId },
      repositoryUrl: repositoryBrowserUrl(parsed),
      skills: skills.map(({ name, description }) => ({
        ref: { source: cliSource, sourceId: parsed.sourceId, name, ref: parsed.ref, path: parsed.path },
        summary: description,
        repositoryUrl: repositoryBrowserUrl(parsed),
      })),
    };
  };

  const collections = new Collections({
    saved, operations,
    async listRepository(source) {
      return (await list(source)).skills.map((item) => item.ref);
    },
  });

  async function compareUpdate(install: InstalledSkill): Promise<UpdatePreviewContent> {
    const entry = install.lockEntry;
    const source = install.sourceUrl ?? entry?.sourceUrl ?? entry?.source;
    if (!source || !install.path) {
      return { status: "unavailable", reason: "The installed files or locked upstream source are unavailable." };
    }
    const parsed = parseRepositorySource(source);
    const upstream = await previews.openPreview({
      remote: parsed.remote,
      ref: entry?.ref ?? parsed.ref,
      path: entry?.skillPath ?? parsed.path,
      skillName: install.renamedFrom ?? entry?.skillName ?? install.name,
    });
    try {
      const compared = await previews.compareInstalled(upstream.id, install.path);
      if (compared.document.local.kind !== "text" || compared.document.upstream.kind !== "text") {
        return { status: "unavailable", reason: "Both versions of SKILL.md could not be read." };
      }
      return {
        status: "available", revision: compared.revision,
        before: compared.document.local.text, after: compared.document.upstream.text,
        added: compared.added, changed: compared.changed, removed: compared.removed,
      };
    } finally {
      await previews.closePreview(upstream.id);
    }
  }

  async function installedRoot(input: Record<string, unknown>) {
    const scope = scopeFrom(input.scope);
    const name = text(input.name);
    const installed = await operations.getInventory(scope);
    const found = installed.find((item) => item.name === name && item.path);
    if (!found?.path) throw new Error("The installed skill directory is unavailable.");
    return found.path;
  }

  return {
    async run(name: RequestName, payload: unknown, signal: AbortSignal) {
      const input = record(payload) ?? {};
      switch (name) {
        case "search":
          return catalog.search(text(input.query, 180), signal);
        case "repository":
          return list(text(input.source, 2_048), signal);
        case "metadata": {
          if (typeof input.sourceOnly === "string") return catalog.getRepositoryStars(text(input.sourceOnly, 255), signal);
          const skill = skillFrom(input.skill);
          return catalog.getPublicMetadata({
            source: skill.sourceId, skillName: skill.name,
            ...(typeof input.catalogId === "string" ? { id: text(input.catalogId, 512) } : {}),
          }, signal);
        }
        case "preview": {
          const skill = skillFrom(input.skill);
          const parsed = parseRepositorySource(skill.source);
          return previews.openPreview({ remote: parsed.remote, ref: skill.ref, path: skill.path, skillName: skill.name }, signal);
        }
        case "previewFile":
          return previews.readPreviewFile(id(input.id), text(input.path, 1_024), signal);
        case "openPreviewFile": {
          const snapshot = id(input.id);
          const path = text(input.path, 1_024);
          const content = await previews.readPreviewFile(snapshot, path, signal);
          signal.throwIfAborted();
          if (content.kind !== "text" || !openPreviewDocument) {
            throw new Error("This source file cannot be opened as a read-only text document.");
          }
          await openPreviewDocument(snapshot, path, content.text);
          return true;
        }
        case "closePreview":
          return previews.closePreview(id(input.id));
        case "inventoryFiles":
          return listInstalledFiles(await installedRoot(input), signal);
        case "readInstalled": {
          const path = text(input.path, 1_024);
          const content = await readInstalledFile(await installedRoot(input), path);
          return path === "SKILL.md" && content.kind === "text"
            ? { ...content, summary: readSkillSummary(content.text) } : content;
        }
        case "openInstalled": {
          const path = await resolveInstalledFile(await installedRoot(input), text(input.path, 1_024));
          if (!path) throw new Error("That file is no longer available.");
          await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path), { preview: true });
          return true;
        }
        case "agents":
          return operations.getAgentTargets(scopeFrom(input.scope));
        case "inventory": {
          const scope = scopeFrom(input.scope);
          const rows = (await operations.getInventory(scope)).map((item) => ({ ...item, sourceId: inventorySourceId(item) }));
          if (!signal.aborted) inventorySnapshots.set(inventoryKey(scope), rows);
          return rows;
        }
        case "inventoryMetrics": {
          const scope = scopeFrom(input.scope);
          const name = text(input.name);
          const row = inventorySnapshots.get(inventoryKey(scope))?.find((item) => item.name === name);
          const source = row?.sourceType === "github" ? row.source : row?.sourceUrl?.startsWith("https://github.com/")
            ? parseRepositorySource(row.sourceUrl).sourceId : undefined;
          const skillName = row?.renamedFrom ?? row?.lockEntry?.skillName ?? name;
          if (!source) return { installs: null, stars: null };
          const { stars, visibility } = await catalog.getRepositoryMetadata(source, signal);
          if (visibility !== "public") return { installs: null, stars };
          const search = await catalog.search(skillName, signal);
          const match = search.status === "ok" && search.skills.find((item) => item.source.toLowerCase() === source.toLowerCase()
            && item.skillName.toLowerCase() === skillName.toLowerCase());
          return { installs: match ? match.installs : null, stars };
        }
        case "check":
          return cli.check(scopeFrom(input.scope), signal);
        case "reviewInstall": {
          if (!Array.isArray(input.skills) || input.skills.length > MAX_INSTALL_SKILLS) {
            throw new Error(`Choose up to ${MAX_INSTALL_SKILLS} skills per install.`);
          }
          return operations.reviewInstall({
            scope: scopeFrom(input.scope), skills: input.skills.map(skillFrom),
            agentIds: names(input.agentIds, 100), acceptReplacements: input.acceptReplacements === true,
          });
        }
        case "install":
          return operations.confirmInstall(id(input.id), input.acceptReplacements === true);
        case "reviewUpdate":
          return operations.previewUpdate(scopeFrom(input.scope), text(input.name));
        case "update":
          return operations.applyUpdate(id(input.id));
        case "reviewRemove":
          return operations.previewRemove(scopeFrom(input.scope), text(input.name), input.agentIds === undefined ? [] : names(input.agentIds, 100));
        case "remove":
          return operations.removeInstall(id(input.id));
        case "readSaved":
          return saved.readSaved();
        case "save":
          return saved.applySavedAction(savedAction(payload));
        case "previewCollection": {
          const scope = scopeFrom(input.scope);
          if (typeof input.id === "string") return collections.previewCollection(id(input.id), scope);
          if (!Array.isArray(input.entries) || input.entries.length > 100) throw new Error("Choose a valid collection.");
          return collections.previewEntries(input.entries.map(entryFrom), scope);
        }
        case "reviewCollection":
          return collections.reviewCollection(id(input.id), {
            itemIds: names(input.itemIds, 500, 4_000), agentIds: names(input.agentIds, 100),
            acceptReplacements: input.acceptReplacements === true,
          });
        case "installCollection":
          return collections.installCollection(id(input.id));
        case "reviewRetry":
          return collections.reviewRetry(id(input.id), text(input.itemId, 4_000));
        case "retryItem":
          return collections.retryCollectionItem(id(input.id), text(input.itemId, 4_000), id(input.reviewId), input.acceptReplacements === true);
        case "recommendations":
          return input.refresh === true ? recommendations.refresh() : recommendations.read();
        case "copy": {
          if (typeof input.text !== "string" || !input.text || input.text.length > 16_384 || input.text.includes("\0")) {
            throw new Error("The command could not be copied.");
          }
          await vscode.env.clipboard.writeText(input.text);
          return true;
        }
        case "openExternal": {
          const url = new URL(text(input.url, 2_048));
          if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
            throw new Error("That link could not be opened as a web URL.");
          }
          return vscode.env.openExternal(vscode.Uri.parse(url.href));
        }
      }
    },
    dispose() {
      void previews.dispose();
    },
  };
}
