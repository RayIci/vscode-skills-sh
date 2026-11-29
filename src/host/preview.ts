import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdtemp, open, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, posix } from "node:path";
import { parseDocument } from "yaml";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_TREE_BYTES = 8 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
const MAX_PACK_BYTES = 128 * 1024 * 1024;
const MAX_SKILL_FILES = 512;
const MAX_SNAPSHOTS = 4;
const SNAPSHOT_MS = 10 * 60_000;
const invalidControl = /[\p{Cc}\p{Cf}]/u;
const invalidFileName = /[<>:"\\|?*\p{Cc}\p{Cf}]/u;
const windowsDevice = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
const sha = /^(?:[\da-f]{40}|[\da-f]{64})$/;
const githubRepo = /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i;
const versionPin = /^v?\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export interface RepositorySource {
  source: string;
  sourceId: string;
  remote: string;
  ref?: string;
  path?: string;
  skillFilter?: string;
}

export interface PreviewSubject {
  remote: string;
  skillName: string;
  ref?: string;
  path?: string;
}

type UnavailableFile = "oversized" | "binary" | "symlink" | "submodule" | "unsupported" | "missing";
export type PreviewFileContent = { kind: "text"; text: string } | { kind: UnavailableFile };
export type PreviewFileKind = "file" | "symlink" | "submodule" | "unsupported" | "oversized";

export interface PreviewFile {
  path: string;
  kind: PreviewFileKind;
  size?: number;
}

export interface SkillPreview {
  id: string;
  revision: string;
  skillPath: string;
  files: PreviewFile[];
  document: PreviewFileContent;
  summary: string | null;
}

export interface InstalledComparison {
  revision: string;
  added: string[];
  changed: string[];
  removed: string[];
  unavailable: string[];
  document: { local: PreviewFileContent; upstream: PreviewFileContent };
}

interface TreeFile extends PreviewFile {
  objectId: string;
}

interface Snapshot {
  directory: string;
  files: Map<string, TreeFile>;
  info: SkillPreview;
  expiration: NodeJS.Timeout;
}

export class PreviewError extends Error {
  constructor(
    readonly code: "invalid-source" | "git-unavailable" | "unreachable" | "missing-skill" | "ambiguous-skill" | "limit" | "expired" | "local-unavailable",
    message: string,
  ) {
    super(message);
  }
}

function invalidSource(): never {
  throw new PreviewError("invalid-source", "Enter a repository shorthand or a supported Git URL with valid selectors.");
}

function matchesFilePath(value: string): boolean {
  return value.length > 0 && value.length <= 1_024 && value.split("/").length <= 40
    && value.split("/").every((part) => part.length > 0 && part.length <= 255
      && part !== "." && part !== ".." && part.toLowerCase() !== ".git"
      && !part.endsWith(".") && !part.endsWith(" ")
      && !invalidFileName.test(part) && !windowsDevice.test(part));
}

function validRef(ref: string): boolean {
  return ref.length <= 250 && /^[a-z0-9_][a-z0-9_./+-]*$/i.test(ref)
    && !ref.includes("..") && !ref.endsWith(".")
    && ref.split("/").every((part) => part.length > 0 && !part.startsWith(".") && !part.endsWith(".lock"));
}

function parseSelector(value: string | undefined, limit: number): string | undefined {
  if (!value) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    invalidSource();
  }
  if (decoded.length > limit || decoded.startsWith("-") || invalidControl.test(decoded)) invalidSource();
  return decoded;
}

function remotePath(raw: string): string[] {
  const parts = raw.replace(/^\//, "").replace(/\/$/, "").split("/");
  for (const part of parts) {
    const decoded = parseSelector(part, 255);
    if (!decoded || decoded === "." || decoded === ".." || /[\/\\]/.test(decoded)) invalidSource();
  }
  return parts;
}

function defaultGitHubHost(env: NodeJS.ProcessEnv): string {
  const configured = env.GH_HOST?.trim();
  if (!configured) return "github.com";
  try {
    const url = new URL(`https://${configured}`);
    if (!url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/") {
      return url.hostname;
    }
  } catch {
    // Match the CLI default for invalid GH_HOST values.
  }
  return "github.com";
}

function repositoryId(host: string, path: string): string {
  const base = path.replace(/\.git$/, "");
  return host === "github.com" ? base.toLowerCase() : `${host}/${base}`;
}

export function parseRepositorySource(value: string, env: NodeJS.ProcessEnv = process.env): RepositorySource {
  const source = value.trim();
  if (!source || source.length > 2_048 || invalidControl.test(source) || source.includes("\\")) invalidSource();
  const [base, fragment, extraFragment] = source.split("#");
  if (extraFragment !== undefined || fragment === "" || !base) invalidSource();
  const [rawRef, rawFilter, extraFilter] = fragment?.split("@") ?? [];
  if (extraFilter !== undefined || rawFilter === "") invalidSource();
  let ref = parseSelector(rawRef, 250);
  let skillFilter = parseSelector(rawFilter, 255);
  let path: string | undefined;
  let remote: string;
  let sourceId: string;
  const defaultGitHub = defaultGitHubHost(env);
  const input = base.startsWith("github:") ? base.slice(7)
    : base.startsWith("gitlab:") ? `https://gitlab.com/${base.slice(7)}` : base;
  const shorthand = /^([^/:]+)\/([^/@:]+)(?:@([^/]+)|\/(.+?))?\/?$/.exec(input);
  const scp = /^git@([a-z0-9][a-z0-9.-]*):(.+)$/i.exec(input);
  if (shorthand && githubRepo.test(`${shorthand[1]}/${shorthand[2]}`)) {
    const repo = `${shorthand[1]}/${shorthand[2].replace(/\.git$/, "")}`;
    remote = `https://${defaultGitHub}/${repo}.git`;
    sourceId = repositoryId(defaultGitHub, repo);
    const suffix = parseSelector(shorthand[3], 255);
    if (!fragment && suffix && (versionPin.test(suffix) || /^[a-f0-9]{40}$/i.test(suffix))) ref = suffix;
    else skillFilter ??= suffix;
    path = shorthand[4];
  } else if (scp) {
    const host = scp[1].toLowerCase();
    const parts = remotePath(scp[2]);
    if (parts.length < 2 || /[?#\s]/.test(scp[2])) invalidSource();
    const isGitHub = host === "github.com" || host === defaultGitHub;
    if (isGitHub && parts[2] === "tree" && parts[3]) {
      ref = parts[3];
      path = parts.slice(4).join("/") || undefined;
      parts.splice(2);
    }
    const repo = parts.join("/");
    if (isGitHub && !githubRepo.test(repo)) invalidSource();
    remote = `git@${host}:${repo}`;
    sourceId = repositoryId(host, repo);
  } else {
    const urlMatch = /^(https?|ssh):\/\/([^/]+)(\/.*)$/.exec(input);
    if (!urlMatch || /[?\s]/.test(input)) invalidSource();
    const parts = remotePath(urlMatch[3]);
    let url: URL;
    try {
      url = new URL(input);
    } catch {
      invalidSource();
    }
    if (!url.hostname || url.password
      || (url.username && (url.protocol !== "ssh:" || !/^[a-z0-9_][a-z0-9._-]{0,63}$/i.test(url.username)))) invalidSource();
    const isGitHub = (url.hostname === "github.com" || url.hostname === defaultGitHub) && !url.port;
    const gitlabTree = parts.findIndex((part, index) => part === "-" && parts[index + 1] === "tree");
    const tree = isGitHub && parts[2] === "tree" ? 2 : gitlabTree;
    const treeRef = isGitHub ? tree + 1 : tree + 2;
    if (tree >= 0) {
      if (!parts[treeRef]) invalidSource();
      ref = parts[treeRef];
      path = parts.slice(treeRef + 1).join("/") || undefined;
      parts.splice(tree);
    }
    const repo = parts.join("/");
    if (!repo || (isGitHub && !githubRepo.test(repo))) invalidSource();
    if (["raw.githubusercontent.com", "codeload.github.com", "objects.githubusercontent.com"].includes(url.hostname)) invalidSource();
    const addSuffix = isGitHub || url.hostname === "gitlab.com" || tree >= 0;
    url.pathname = `/${addSuffix ? `${repo.replace(/\.git$/, "")}.git` : repo}`;
    remote = url.href;
    sourceId = repositoryId(url.host, repo);
  }
  if ((ref && !validRef(ref)) || (path && !matchesFilePath(path))) invalidSource();
  return {
    source, sourceId, remote,
    ...(ref ? { ref } : {}),
    ...(path ? { path } : {}),
    ...(skillFilter ? { skillFilter } : {}),
  };
}

function gitEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https:http:ssh" };
  const isolated: string[] = [
    "GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_CONFIG", "GIT_QUARANTINE_PATH",
  ];
  for (const key of isolated) delete (env as NodeJS.ProcessEnv)[key];
  return env;
}

const gitEnvironmentOptions = [
  "-c", "maintenance.auto=false", "-c", "gc.auto=0", "-c", "fetch.unpackLimit=1",
  "-c", "fetch.fsckObjects=true", "-c", "http.followRedirects=false",
];

function git(directory: string, args: string[], signal: AbortSignal, maxBuffer = MAX_TREE_BYTES, inputFd?: number): Promise<Buffer> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["-c", `core.hooksPath=${join(directory, "disabled-hooks")}`, ...gitEnvironmentOptions, ...args], {
      cwd: directory, env: gitEnvironment(), signal, stdio: [inputFd ?? "ignore", "pipe", "ignore"], windowsHide: true,
    });
    let failure: NodeJS.ErrnoException | undefined;
    let bytes = 0;
    const output: Buffer[] = [];
    child.on("error", (error) => { failure = error; });
    child.stdout?.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBuffer) child.kill();
      else output.push(chunk);
    });
    child.on("close", (code) => {
      if (signal.aborted) {
        reject(signal.reason);
      } else if (bytes > maxBuffer) {
        reject(new PreviewError("limit", "The repository exceeds the preview limits."));
      } else if (failure?.code === "ENOENT") {
        reject(new PreviewError("git-unavailable", "Git was unavailable on the extension host."));
      } else if (code === 0 && !failure) {
        resolve(Buffer.concat(output, bytes));
      } else {
        reject(new PreviewError("unreachable", "Git could not read the selected repository or revision. Check the source and host credentials, then retry."));
      }
    });
  });
}

async function fetchSnapshot(directory: string, remote: string, ref: string | undefined, signal: AbortSignal): Promise<string> {
  await git(directory, ["init", "--bare", "--template="], signal);
  const packLimit = new AbortController();
  let checking: Promise<void> | undefined;
  const interval = setInterval(() => {
    checking ??= checkPackSize(directory).catch((error) => packLimit.abort(error)).finally(() => { checking = undefined; });
  }, 250);
  interval.unref();
  const combined = AbortSignal.any([signal, packLimit.signal]);
  const args = ["fetch", "--no-tags", "--no-recurse-submodules", "--depth=1", "--", remote, ref ?? "HEAD"];
  try {
    try {
      await git(directory, args, combined);
    } catch (error) {
      combined.throwIfAborted();
      if (!canTryGitHubCredentials(error, remote)) throw error;
      try {
        await git(directory, ["-c", "credential.https://github.com.helper=!gh auth git-credential", ...args], combined);
      } catch (authError) {
        combined.throwIfAborted();
        if (!canTryGitHubCredentials(authError, remote)) throw authError;
        const ssh = `git@github.com:${new URL(remote).pathname.slice(1)}`;
        await git(directory, [...args.slice(0, -2), ssh, ref ?? "HEAD"], combined);
      }
    }
  } finally {
    clearInterval(interval);
    await checking;
  }
  combined.throwIfAborted();
  await checkPackSize(directory);
  const revision = (await git(directory, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], signal, 256)).toString().trim();
  if (!sha.test(revision)) throw new PreviewError("unreachable", "Git returned an invalid revision for this source.");
  return revision;
}

function canTryGitHubCredentials(error: unknown, remote: string): boolean {
  return error instanceof PreviewError && error.code === "unreachable" && remote.startsWith("https://github.com/");
}

async function checkPackSize(directory: string): Promise<void> {
  const pack = join(directory, "objects", "pack");
  let bytes = 0;
  for (const name of await readdir(pack)) {
    // Git can rename temporary pack files while it is fetching.
    bytes += (await lstat(join(pack, name)).catch(() => null))?.size ?? 0;
    if (bytes > MAX_PACK_BYTES) throw new PreviewError("limit", "The repository exceeds the preview size limit.");
  }
}

function decodeUtf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function textContent(bytes: Buffer): PreviewFileContent {
  const text = decodeUtf8(bytes);
  return text === null || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)
    ? { kind: "binary" } : { kind: "text", text };
}

async function readTree(directory: string, revision: string, path: string | undefined, signal: AbortSignal): Promise<TreeFile[]> {
  const output = await git(directory, ["--literal-pathspecs", "ls-tree", "-r", "-z", "-l", revision, ...(path ? ["--", path] : [])], signal);
  const files: TreeFile[] = [];
  for (let start = 0; start < output.length;) {
    const end = output.indexOf(0, start);
    if (end < 0) throw new PreviewError("unreachable", "Git returned an invalid file listing.");
    const entry = decodeUtf8(output.subarray(start, end));
    start = end + 1;
    if (!entry) continue;
    const row = /^([0-7]{6}) (blob|commit) ([0-9a-f]+) +(-|\d+)\t(.+)$/.exec(entry);
    if (!row) continue;
    const [, mode, , objectId, bytes, filePath] = row;
    if (!sha.test(objectId) || !matchesFilePath(filePath)) continue;
    const size = bytes === "-" ? undefined : Number(bytes);
    let kind: PreviewFileKind;
    switch (mode) {
      case "120000": kind = "symlink"; break;
      case "160000": kind = "submodule"; break;
      case "100644":
      case "100755":
        kind = size === undefined || !Number.isSafeInteger(size) || size > MAX_FILE_BYTES ? "oversized" : "file";
        break;
      default: kind = "unsupported";
    }
    files.push({ kind, objectId, path: filePath, ...(size === undefined ? {} : { size }) });
  }
  return files;
}

interface DocumentMetadata {
  name: string;
  summary: string | null;
}

function frontmatter(text: string): DocumentMetadata | null {
  const block = /^\uFEFF?---\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (!block || block.index !== 0) return null;
  try {
    const parsed = parseDocument(block[1], { schema: "core" });
    if (parsed.errors.length) return null;
    const data: unknown = parsed.toJS({ maxAliasCount: 0 });
    if (!data || typeof data !== "object" || !("name" in data) || typeof data.name !== "string") return null;
    const name = data.name.replace(/\s+/g, " ").trim();
    if (!name || name.length > 255 || invalidControl.test(name)) return null;
    const description = "description" in data && typeof data.description === "string" ? data.description : "";
    const summary = description.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 1_000);
    return { name, summary: summary || null };
  } catch {
    return null;
  }
}

export function readSkillSummary(text: string): string | null {
  return frontmatter(text)?.summary ?? null;
}

async function readDocuments(directory: string, entries: TreeFile[], signal: AbortSignal): Promise<Buffer[]> {
  const bytes = entries.reduce((total, file) => total + (file.size ?? 0), 0);
  if (entries.length > 2_048 || bytes > MAX_DOCUMENT_BYTES) {
    throw new PreviewError("limit", "This repository has too many skill documents to identify the selected skill. Try a repository subdirectory.");
  }
  if (entries.length === 0) return [];
  const inputPath = join(directory, "preview-documents");
  await writeFile(inputPath, entries.map((file) => file.objectId).join("\n") + "\n", { flag: "wx" });
  const input = await open(inputPath, "r");
  let output: Buffer;
  try {
    output = await git(directory, ["cat-file", "--batch"], signal, MAX_DOCUMENT_BYTES + 256 * 1024, input.fd);
  } finally {
    await input.close();
  }
  const documents: Buffer[] = [];
  let start = 0;
  for (const entry of entries) {
    const newline = output.indexOf(10, start);
    if (newline < 0 || entry.size === undefined || output.subarray(start, newline).toString() !== `${entry.objectId} blob ${entry.size}`) {
      throw new PreviewError("unreachable", "Git returned an invalid skill document.");
    }
    const end = newline + 1 + entry.size;
    if (output[end] !== 10) throw new PreviewError("unreachable", "Git returned an invalid skill document.");
    documents.push(output.subarray(newline + 1, end));
    start = end + 1;
  }
  return documents;
}

function normalizedName(name: string): string {
  return name.toLowerCase().replace(/[\s_]+/g, "-");
}

async function chooseSkill(directory: string, files: TreeFile[], skillName: string, path: string | undefined, signal: AbortSignal) {
  let documents = files.filter((file) => file.kind === "file" && posix.basename(file.path) === "SKILL.md");
  if (path) {
    const direct = path.endsWith("/SKILL.md") || path === "SKILL.md" ? path : `${path}/SKILL.md`;
    const matching = documents.filter((file) => file.path === direct);
    if (matching.length > 0) documents = matching;
  }
  const contents = await readDocuments(directory, documents, signal);
  const metadata = documents.flatMap((file, index) => {
    const doc = textContent(contents[index]);
    if (doc.kind !== "text") return [];
    const info = frontmatter(doc.text);
    return info ? [{ file, doc, ...info }] : [];
  });
  const exact = metadata.filter(({ name }) => name.toLowerCase() === skillName.toLowerCase());
  const matching = exact.length > 0 ? exact : metadata.filter(({ name }) => normalizedName(name) === normalizedName(skillName));
  if (matching.length > 1) {
    throw new PreviewError("ambiguous-skill", "Multiple skill documents match this name. Select a repository subdirectory to preview it.");
  }
  if (!matching[0]) throw new PreviewError("missing-skill", "The selected skill document could not be verified at this revision.");
  return matching[0];
}

function fileInfo({ kind, path, size }: PreviewFile): PreviewFile {
  return { kind, path, ...(size === undefined ? {} : { size }) };
}

function detectLimit(fileCount: number): void {
  if (fileCount > MAX_SKILL_FILES) throw new PreviewError("limit", "The skill contains more files than can be previewed.");
}

interface InstalledFile extends PreviewFile {
  absolutePath: string;
}

async function installedRoot(root: string): Promise<string | null> {
  if (!isAbsolute(root)) return null;
  const canonical = await realpath(root).catch(() => null);
  return canonical && (await lstat(canonical).catch(() => null))?.isDirectory() ? canonical : null;
}

async function installedEntry(canonical: string, filePath: string): Promise<InstalledFile | null> {
  if (!matchesFilePath(filePath)) return null;
  const parts = filePath.split("/");
  let absolutePath = canonical;
  for (const part of parts.slice(0, -1)) {
    absolutePath = join(absolutePath, part);
    if (!(await lstat(absolutePath).catch(() => null))?.isDirectory()) return null;
  }
  absolutePath = join(absolutePath, parts[parts.length - 1]);
  const entry = await lstat(absolutePath).catch(() => null);
  if (!entry) return null;
  if (entry.isSymbolicLink()) return { path: filePath, absolutePath, kind: "symlink" };
  if (entry.isDirectory()) return null;
  if (!entry.isFile()) return { path: filePath, absolutePath, kind: "unsupported" };
  if (await realpath(absolutePath).catch(() => null) !== absolutePath) return null;
  return { path: filePath, absolutePath, kind: entry.size > MAX_FILE_BYTES ? "oversized" : "file", size: entry.size };
}

export async function resolveInstalledFile(root: string, filePath: string): Promise<string | null> {
  const canonical = await installedRoot(root);
  const entry = canonical && await installedEntry(canonical, filePath);
  return entry && (entry.kind === "file" || entry.kind === "oversized") ? entry.absolutePath : null;
}

async function installedBytes(canonical: string, entry: InstalledFile): Promise<Buffer | null> {
  const file = await open(entry.absolutePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
  if (!file) return null;
  try {
    const actual = await file.stat();
    const resolved = await installedEntry(canonical, entry.path);
    if (resolved?.kind !== "file" || !actual.isFile() || actual.size > MAX_FILE_BYTES) return null;
    const expected = await lstat(resolved.absolutePath).catch(() => null);
    if (!expected || actual.dev !== expected.dev || actual.ino !== expected.ino) return null;
    const bytes = Buffer.alloc(actual.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, offset);
      if (read.bytesRead === 0) break;
      offset += read.bytesRead;
    }
    const after = await file.stat();
    return offset === actual.size && after.size === actual.size && after.mtimeMs === actual.mtimeMs
      ? bytes.subarray(0, offset) : null;
  } finally {
    await file.close();
  }
}

export async function readInstalledFile(root: string, filePath: string): Promise<PreviewFileContent> {
  const canonical = await installedRoot(root);
  if (!canonical) return { kind: "missing" };
  const entry = await installedEntry(canonical, filePath);
  if (!entry) return { kind: "missing" };
  if (entry.kind !== "file") return { kind: entry.kind };
  const bytes = await installedBytes(canonical, entry);
  return bytes ? textContent(bytes) : { kind: "unsupported" };
}

async function installedFiles(canonical: string, signal?: AbortSignal): Promise<Map<string, InstalledFile>> {
  const files = new Map<string, InstalledFile>();
  const pending = [""];
  let visited = 0;
  while (pending.length) {
    signal?.throwIfAborted();
    const dir = pending.pop()!;
    const absoluteDir = dir ? join(canonical, dir) : canonical;
    if (await realpath(absoluteDir).catch(() => null) !== absoluteDir) {
      throw new PreviewError("local-unavailable", "The installed skill changed while its files were being read.");
    }
    const children = await readdir(absoluteDir, { withFileTypes: true }).catch(() => null);
    if (!children) throw new PreviewError("local-unavailable", "The installed skill files could not be read.");
    visited += children.length;
    detectLimit(visited);
    for (const child of children) {
      const path = dir ? `${dir}/${child.name}` : child.name;
      if (!matchesFilePath(path)) continue;
      if (child.isDirectory()) {
        pending.push(path);
      } else {
        const entry = await installedEntry(canonical, path);
        if (entry) files.set(path, entry);
      }
    }
  }
  return files;
}

export async function listInstalledFiles(root: string, signal?: AbortSignal): Promise<PreviewFile[]> {
  const canonical = await installedRoot(root);
  if (!canonical) throw new PreviewError("local-unavailable", "The installed skill directory is unavailable.");
  return Array.from((await installedFiles(canonical, signal)).values(), fileInfo)
    .sort((left, right) => left.path.localeCompare(right.path));
}

function blobHash(data: Buffer, revision: string): string {
  return createHash(revision.length === 40 ? "sha1" : "sha256").update(`blob ${data.length}\0`).update(data).digest("hex");
}

export class PreviewManager {
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly lifecycle = new AbortController();
  private opening = 0;

  async openPreview(subject: PreviewSubject, signal?: AbortSignal): Promise<SkillPreview> {
    const source = parseRepositorySource(subject.remote);
    if (!subject.skillName || subject.skillName.length > 255 || invalidControl.test(subject.skillName)
      || (subject.path && !matchesFilePath(subject.path)) || (subject.ref && !validRef(subject.ref))
      || source.ref || source.path || source.skillFilter) invalidSource();
    const timeout = AbortSignal.timeout(30_000);
    const combined = AbortSignal.any([this.lifecycle.signal, timeout, ...(signal ? [signal] : [])]);
    combined.throwIfAborted();
    if (this.opening >= MAX_SNAPSHOTS) throw new PreviewError("limit", "Other repository previews are loading. Try again shortly.");
    this.opening++;
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), "skills-manager-preview-"));
      const revision = await fetchSnapshot(directory, source.remote, subject.ref, combined);
      const inspectedPath = subject.path && posix.basename(subject.path) === "SKILL.md"
        ? posix.dirname(subject.path) : subject.path;
      const allFiles = await readTree(directory, revision, inspectedPath === "." ? undefined : inspectedPath, combined);
      const skill = await chooseSkill(directory, allFiles, subject.skillName, subject.path, combined);
      const skillPath = posix.dirname(skill.file.path);
      const prefix = skillPath === "." ? "" : `${skillPath}/`;
      const files = new Map<string, TreeFile>();
      for (const file of allFiles) {
        if (!file.path.startsWith(prefix)) continue;
        const path = file.path.slice(prefix.length);
        files.set(path, { ...file, path });
        detectLimit(files.size);
      }
      const id = randomUUID();
      const info = { id, revision, skillPath: prefix ? skillPath : "", files: Array.from(files.values(), fileInfo), document: skill.doc, summary: skill.summary };
      combined.throwIfAborted();
      const expiration = setTimeout(() => { void this.closePreview(id).catch(() => undefined); }, SNAPSHOT_MS);
      expiration.unref();
      this.snapshots.set(id, { directory, files, info, expiration });
      if (this.snapshots.size > MAX_SNAPSHOTS) {
        const oldest = this.snapshots.keys().next().value;
        if (oldest !== undefined) await this.closePreview(oldest);
      }
      return info;
    } catch (error) {
      if (directory) await rm(directory, { recursive: true, force: true });
      if (timeout.aborted) throw new PreviewError("unreachable", "The repository preview timed out. Try again or select a narrower repository path.");
      throw error;
    } finally {
      this.opening--;
    }
  }

  async readPreviewFile(previewId: string, relativePath: string, signal?: AbortSignal): Promise<PreviewFileContent> {
    signal?.throwIfAborted();
    const snapshot = this.snapshots.get(previewId);
    const file = snapshot?.files.get(relativePath);
    if (!snapshot || !file) return { kind: "missing" };
    if (file.kind !== "file") return { kind: file.kind };
    if (relativePath === "SKILL.md") return snapshot.info.document;
    const timeout = AbortSignal.timeout(5_000);
    const combined = AbortSignal.any([this.lifecycle.signal, timeout, ...(signal ? [signal] : [])]);
    const bytes = await git(snapshot.directory, ["cat-file", "blob", file.objectId], combined, MAX_FILE_BYTES);
    return textContent(bytes);
  }

  async compareInstalled(previewId: string, root: string, signal?: AbortSignal): Promise<InstalledComparison> {
    const snapshot = this.snapshots.get(previewId);
    if (!snapshot) throw new PreviewError("expired", "Reopen the skill preview before comparing files.");
    const canonical = await installedRoot(root);
    if (!canonical) throw new PreviewError("local-unavailable", "The installed skill directory is unavailable.");
    const combined = AbortSignal.any([this.lifecycle.signal, AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]);
    const localFiles = await installedFiles(canonical, combined);
    const paths = [...new Set([...snapshot.files.keys(), ...localFiles.keys()])].sort();
    const localDocument = await readInstalledFile(canonical, "SKILL.md");
    const comparison: InstalledComparison = {
      revision: snapshot.info.revision, added: [], changed: [], removed: [], unavailable: [],
      document: { local: localDocument, upstream: snapshot.info.document },
    };
    for (const path of paths) {
      combined.throwIfAborted();
      const upstream = snapshot.files.get(path);
      const local = localFiles.get(path);
      if (local && local.kind !== "file" && local.kind !== "oversized"
        || upstream && upstream.kind !== "file" && upstream.kind !== "oversized") {
        comparison.unavailable.push(path);
      } else if (!local) {
        comparison.added.push(path);
      } else if (!upstream) {
        comparison.removed.push(path);
      } else if (local.size !== upstream.size) {
        comparison.changed.push(path);
      } else if (local.kind === "oversized" || upstream.kind === "oversized") {
        comparison.unavailable.push(path);
      } else {
        const bytes = await installedBytes(canonical, local);
        if (!bytes) comparison.unavailable.push(path);
        else if (blobHash(bytes, snapshot.info.revision) !== upstream.objectId) comparison.changed.push(path);
      }
    }
    return comparison;
  }

  async closePreview(previewId: string): Promise<void> {
    const snapshot = this.snapshots.get(previewId);
    if (!snapshot) return;
    this.snapshots.delete(previewId);
    clearTimeout(snapshot.expiration);
    await rm(snapshot.directory, { recursive: true, force: true });
  }

  async dispose(): Promise<void> {
    this.lifecycle.abort();
    await Promise.all([...this.snapshots.keys()].map((id) => this.closePreview(id)));
  }
}
