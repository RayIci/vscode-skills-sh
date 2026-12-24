const SKILLS_SH = "https://www.skills.sh";
const GITHUB_API = "https://api.github.com";
const METADATA_CACHE_MS = 30 * 60_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const ownerPattern = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const repositoryPattern = /^(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i;
const websitePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const slugPattern = /^[a-z0-9_][a-z0-9_.-]{0,199}$/i;
const controlPattern = /[\p{Cc}\p{Cf}]/u;
const providerPages = new Map([
  ["ath", "agent-trust-hub"],
  ["socket", "socket"],
  ["snyk", "snyk"],
]);

export interface CatalogSkill {
  id: string;
  name: string;
  source: string;
  skillName: string;
  installs: number | null;
  url: string;
}

type Unavailable = "rate-limited" | "timeout" | "invalid-response" | "network";
export type CatalogSearch =
  | { status: "ok"; skills: CatalogSkill[] }
  | { status: "unavailable"; reason: Unavailable };

export interface PublishedAudit {
  provider: string;
  risk: string;
  analyzedAt: string;
  alerts?: number;
  score?: number;
  url: string;
}

export interface PublicMetadata {
  visibility: "public" | "private" | "unknown";
  stars: number | null;
  audits: PublishedAudit[] | null;
  catalogUrl: string | null;
}

type RepositoryMetadata = Pick<PublicMetadata, "visibility" | "stars">;
type MetadataSubject = Pick<CatalogSkill, "source" | "skillName"> & Partial<Pick<CatalogSkill, "id">>;
type Fetcher = (input: URL, init: RequestInit) => Promise<Response>;
const unknownRepository: RepositoryMetadata = { visibility: "unknown", stars: null };

interface CatalogOptions {
  fetch?: Fetcher;
  env?: NodeJS.ProcessEnv;
}

class CatalogRequestError extends Error {
  constructor(readonly reason: Unavailable) {
    super(reason);
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function counter(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function githubRepository(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const [owner, repo, extra] = value.split("/");
  return owner && repo && extra === undefined && ownerPattern.test(owner) && repositoryPattern.test(repo)
    ? `${owner}/${repo}`
    : null;
}

function catalogId(value: unknown, source: string): string | null {
  if (typeof value !== "string") return null;
  const [owner, repo, slug, extra] = value.split("/");
  return slug && extra === undefined && slugPattern.test(slug)
    && `${owner}/${repo}`.toLowerCase() === source.toLowerCase()
    ? value
    : null;
}

function parseCatalog(value: unknown): CatalogSkill[] {
  const data = record(value);
  if (!data || !Array.isArray(data.skills) || data.skills.length > 250
    || (data.count !== undefined && counter(data.count) === null)) {
    throw new CatalogRequestError("invalid-response");
  }
  const supported = new Map<string, CatalogSkill>();
  let recognized = false;
  for (const value of data.skills as unknown[]) {
    const skill = record(value);
    const name = skill?.name;
    if (!skill || typeof name !== "string" || !name.trim()
      || name.length > 300 || controlPattern.test(name)) continue;
    if (skill.skillId !== undefined && (typeof skill.skillId !== "string" || !slugPattern.test(skill.skillId))) {
      continue;
    }
    const source = githubRepository(skill.source);
    if (!source && typeof skill.source === "string" && typeof skill.id === "string" && websitePattern.test(skill.source)) {
      const [host, slug, extra] = skill.id.split("/");
      if (host === skill.source && slug && extra === undefined && slugPattern.test(slug)) recognized = true;
    }
    const id = source && catalogId(skill.id, source);
    if (!source || !id) continue;
    recognized = true;
    supported.set(id, {
      id, name: name.trim(), source, skillName: skill.skillId ?? id.slice(id.lastIndexOf("/") + 1),
      installs: counter(skill.installs), url: `${SKILLS_SH}/${id}`,
    });
  }
  if (!recognized && data.skills.length) throw new CatalogRequestError("invalid-response");
  return [...supported.values()];
}

function parseRepository(value: unknown, source: string): RepositoryMetadata {
  const repo = record(value);
  if (typeof repo?.full_name !== "string" || repo.full_name.toLowerCase() !== source.toLowerCase()) {
    return { visibility: "unknown", stars: null };
  }
  if (repo.private === true || repo.visibility === "private" || repo.visibility === "internal") {
    return { visibility: "private", stars: null };
  }
  return repo.private === false && repo.visibility === "public"
    ? { visibility: "public", stars: counter(repo.stargazers_count) }
    : { visibility: "unknown", stars: null };
}

function parseAudits(value: unknown, skillName: string, catalogUrl: string): PublishedAudit[] | null {
  const data = record(value);
  const reports = data && Object.hasOwn(data, skillName) ? record(data[skillName]) : null;
  if (!reports) return null;
  const audits: PublishedAudit[] = [];
  for (const [provider, value] of Object.entries(reports).slice(0, 30)) {
    const report = record(value);
    if (!slugPattern.test(provider) || !report
      || typeof report.risk !== "string" || !slugPattern.test(report.risk)
      || typeof report.analyzedAt !== "string" || report.analyzedAt.length > 48
      || !Number.isFinite(Date.parse(report.analyzedAt))) continue;
    const page = providerPages.get(provider);
    const alerts = counter(report.alerts);
    const score = report.score;
    audits.push({
      provider, risk: report.risk, analyzedAt: report.analyzedAt,
      ...(alerts === null ? {} : { alerts }),
      ...(typeof score === "number" && Number.isFinite(score) && score >= 0 ? { score } : {}),
      url: page ? `${catalogUrl}/security/${page}` : catalogUrl,
    });
  }
  return audits.length > 0 ? audits : null;
}

export async function readCatalogJson(response: Response): Promise<unknown> {
  if (!response.body) throw new CatalogRequestError("invalid-response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new CatalogRequestError("invalid-response");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof SyntaxError || error instanceof TypeError) {
      throw new CatalogRequestError("invalid-response");
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

type RepositoryRequest = {
  result: Promise<RepositoryMetadata>;
  controller: AbortController;
  consumers: number;
};

export class CatalogClient {
  private readonly fetch: Fetcher;
  private readonly env: NodeJS.ProcessEnv;
  private readonly repositories = new Map<string, { value: RepositoryMetadata; expires: number }>();
  private readonly repositoryRequests = new Map<string, RepositoryRequest>();
  private githubQueue = Promise.resolve();
  private githubRetryAt = 0;

  constructor(options: CatalogOptions = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.env = options.env ?? process.env;
  }

  async search(query: string, signal?: AbortSignal): Promise<CatalogSearch> {
    signal?.throwIfAborted();
    const trimmed = query.trim();
    if (!trimmed) return { status: "ok", skills: [] };
    if (trimmed.length > 300 || controlPattern.test(trimmed)) {
      return { status: "unavailable", reason: "invalid-response" };
    }
    const url = new URL("/api/search", SKILLS_SH);
    url.searchParams.set("q", trimmed);
    try {
      return { status: "ok", skills: parseCatalog(await this.request(url, signal)) };
    } catch (error) {
      signal?.throwIfAborted();
      return { status: "unavailable", reason: error instanceof CatalogRequestError ? error.reason : "network" };
    }
  }

  async getRepositoryStars(source: string, signal?: AbortSignal): Promise<number | null> {
    return (await this.getRepositoryMetadata(source, signal)).stars;
  }

  async getRepositoryMetadata(source: string, signal?: AbortSignal): Promise<RepositoryMetadata> {
    signal?.throwIfAborted();
    const repository = githubRepository(source);
    return repository ? this.repository(repository, signal) : unknownRepository;
  }

  async getPublicMetadata(skill: MetadataSubject, signal?: AbortSignal): Promise<PublicMetadata> {
    signal?.throwIfAborted();
    const source = githubRepository(skill.source);
    if (!source) return { visibility: "unknown", stars: null, audits: null, catalogUrl: null };
    const repository = await this.repository(source, signal);
    if (repository.visibility !== "public" || !slugPattern.test(skill.skillName)) {
      return { ...repository, audits: null, catalogUrl: null };
    }
    const id = catalogId(skill.id, source) ?? `${source}/${skill.skillName}`;
    const catalogUrl = `${SKILLS_SH}/${id}`;
    if (this.env.DO_NOT_TRACK || this.env.DISABLE_TELEMETRY) {
      return { ...repository, audits: null, catalogUrl };
    }
    const url = new URL("/tele/audit", SKILLS_SH);
    url.searchParams.set("source", source);
    url.searchParams.set("skills", skill.skillName);
    try {
      const audits = parseAudits(await this.request(url, signal), skill.skillName, catalogUrl);
      return { ...repository, audits, catalogUrl };
    } catch {
      signal?.throwIfAborted();
      return { ...repository, audits: null, catalogUrl };
    }
  }

  private async repository(source: string, signal?: AbortSignal): Promise<RepositoryMetadata> {
    const key = source.toLowerCase();
    const cached = this.repositories.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    const pending = this.repositoryRequests.get(key) ?? this.enqueueRepository(source, key);
    pending.consumers++;
    return new Promise((resolve, reject) => {
      const release = () => {
        signal?.removeEventListener("abort", abort);
        pending.consumers--;
        if (pending.consumers === 0 && this.repositoryRequests.get(key) === pending) {
          this.repositoryRequests.delete(key);
          pending.controller.abort();
        }
      };
      const abort = () => { release(); reject(signal?.reason); };
      signal?.addEventListener("abort", abort, { once: true });
      void pending.result.then((result) => {
        if (signal?.aborted) return;
        release();
        resolve(result);
      }, (failure) => {
        if (signal?.aborted) return;
        release();
        reject(failure);
      });
    });
  }

  private enqueueRepository(source: string, key: string) {
    const controller = new AbortController();
    const result = this.githubQueue.then(() => this.loadRepository(source, key, controller.signal)).finally(() => {
      if (this.repositoryRequests.get(key)?.controller === controller) this.repositoryRequests.delete(key);
    });
    const pending = { result, controller, consumers: 0 };
    this.repositoryRequests.set(key, pending);
    this.githubQueue = result.then(() => {}, () => {});
    return pending;
  }

  private async loadRepository(source: string, key: string, signal: AbortSignal): Promise<RepositoryMetadata> {
    signal.throwIfAborted();
    if (this.githubRetryAt > Date.now()) return unknownRepository;
    let value: RepositoryMetadata;
    try {
      value = parseRepository(await this.request(new URL(`/repos/${source}`, GITHUB_API), signal), source);
    } catch {
      signal.throwIfAborted();
      value = unknownRepository;
    }
    this.repositories.set(key, {
      value, expires: Date.now() + (value.visibility === "unknown" ? 30_000 : METADATA_CACHE_MS),
    });
    if (this.repositories.size > 128) {
      const oldest = this.repositories.keys().next().value;
      if (oldest !== undefined) this.repositories.delete(oldest);
    }
    return value;
  }

  private observeGitHubLimit(response: Response) {
    const exhausted = response.headers.get("x-ratelimit-remaining") === "0";
    const retry = response.headers.get("retry-after");
    if (!exhausted && response.status !== 429 && (response.status !== 403 || !retry)) return;
    const now = Date.now();
    const reset = exhausted ? Number(response.headers.get("x-ratelimit-reset")) * 1000 : 0;
    const after = retry ? (/^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry)) : 0;
    this.githubRetryAt = Math.max(this.githubRetryAt, Number.isFinite(reset) ? reset : 0,
      Number.isFinite(after) ? after : 0, now + 1000);
    if (this.githubRetryAt === now + 1000 && !response.ok) this.githubRetryAt = now + 60_000;
  }

  private async request(url: URL, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(5_000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const response = await this.fetch(url, {
        signal: combined, redirect: "error",
        headers: { accept: "application/json", "user-agent": "vscode-skills-manager" },
      });
      if (url.origin === GITHUB_API) this.observeGitHubLimit(response);
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        const limited = response.status === 429
          || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
        throw new CatalogRequestError(limited ? "rate-limited" : "network");
      }
      const data = await readCatalogJson(response);
      combined.throwIfAborted();
      return data;
    } catch (error) {
      signal?.throwIfAborted();
      if (timeout.aborted) throw new CatalogRequestError("timeout");
      throw error;
    }
  }
}
