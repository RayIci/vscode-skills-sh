import seed from "../../catalog/v1.json";
import bundled from "../data/recommendations.json";
import { record } from "../shared/protocol";
import { parseRecommendationCatalog, parseRecommendations, type RecommendationsData, type RepositorySection } from "../shared/recommendations";
import { readCatalogJson } from "./catalog";

const feedUrl = "https://raw.githubusercontent.com/RayIci/vscode-skills-sh/main/catalog/v1.json";
const cacheKey = "skillsManager.recommendations.v1";
const freshFor = 60 * 60 * 1_000;
const retryAfter = 60_000;
const fallback = parseRecommendationCatalog(seed);
const bundledEntries = parseRecommendations(bundled);

interface CatalogStorage {
  get(key: string): unknown;
  update(key: string, value: unknown): PromiseLike<void>;
}

interface Cache {
  sections: RepositorySection[];
  checkedAt: number;
  etag?: string;
}
type FetchCatalog = (input: string, init?: RequestInit) => Promise<Response>;

function validEtag(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 512 && /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(value) ? value : undefined;
}

function readCache(storage: CatalogStorage): Cache | undefined {
  try {
    const stored = record(storage.get(cacheKey));
    if (typeof stored?.checkedAt !== "number" || !Number.isFinite(stored.checkedAt)) return;
    return {
      sections: parseRecommendationCatalog({ schemaVersion: 1, sections: stored.sections }),
      checkedAt: stored.checkedAt,
      etag: validEtag(stored.etag),
    };
  } catch {
    // A previous cache can be discarded if it is unreadable.
    return undefined;
  }
}

export class RecommendationsCatalog {
  private cache: Cache | undefined;
  private inFlight: Promise<RecommendationsData> | undefined;
  private lastAttempt: number | undefined;
  private readonly fetch: FetchCatalog;
  private readonly now: () => number;

  constructor(private readonly storage: CatalogStorage, options: { fetch?: FetchCatalog; now?: () => number } = {}) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
    this.cache = readCache(storage);
  }

  read(): RecommendationsData {
    return { sections: this.cache?.sections ?? fallback, bundled: bundledEntries };
  }

  async refresh(): Promise<RecommendationsData> {
    if (this.inFlight) return this.inFlight;
    const now = this.now();
    if (this.cache && now >= this.cache.checkedAt && now - this.cache.checkedAt < freshFor) return this.read();
    if (this.lastAttempt !== undefined && now >= this.lastAttempt && now - this.lastAttempt < retryAfter) return this.read();

    this.lastAttempt = now;
    this.inFlight = this.download()
      .then(async (cache) => {
        this.cache = cache;
        await this.storage.update(cacheKey, cache);
      })
      .catch(() => undefined)
      .then(() => this.read())
      .finally(() => { this.inFlight = undefined; });
    return this.inFlight;
  }

  private async download(): Promise<Cache> {
    const etag = this.cache?.etag;
    const response = await this.fetch(feedUrl, {
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: etag ? { "If-None-Match": etag } : undefined,
    });
    if (response.status === 304 && this.cache && etag) return { ...this.cache, checkedAt: this.now() };
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("The recommendations catalog could not be fetched.");
    }
    return {
      sections: parseRecommendationCatalog(await readCatalogJson(response)),
      checkedAt: this.now(),
      etag: validEtag(response.headers.get("etag")),
    };
  }
}
