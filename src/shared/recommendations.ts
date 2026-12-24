import type { SkillRef } from "./contracts";
import { record } from "./protocol";

interface Entry {
  id: string;
  title: string;
  description: string;
  category: string;
}

export type Recommendation = (Entry & { kind: "skill"; skill: SkillRef }) | (Entry & { kind: "tool"; url: string });

export interface RepositoryRecommendation {
  id: string;
  kind: "repository";
  title: string;
  description: string;
  repository: string;
}

export interface RepositorySection {
  id: string;
  kind: "repositories";
  title: string;
  entries: RepositoryRecommendation[];
}

export interface RecommendationsData {
  sections: RepositorySection[];
  bundled: Recommendation[];
}

function catalogText(value: unknown, limit: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Invalid recommendations catalog text.");
  }
  return value;
}

function catalogId(value: unknown, used: Set<string>) {
  const id = catalogText(value, 80);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || used.has(id)) throw new Error("Invalid or duplicate catalog ID.");
  used.add(id);
  return id;
}

export function parseRecommendationCatalog(data: unknown): RepositorySection[] {
  const catalog = record(data);
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.sections) || catalog.sections.length > 32) {
    throw new Error("Unsupported recommendations catalog.");
  }

  const sectionIds = new Set<string>();
  const entryIds = new Set<string>();
  const sections: RepositorySection[] = [];
  for (const rawSection of catalog.sections) {
    const section = record(rawSection);
    const id = catalogId(section?.id, sectionIds);
    if (catalogText(section?.kind, 80) !== "repositories") continue;
    if (!Array.isArray(section?.entries) || section.entries.length > 100) throw new Error("Invalid repository section.");

    const entries: RepositoryRecommendation[] = [];
    for (const rawEntry of section.entries) {
      const entry = record(rawEntry);
      const id = catalogId(entry?.id, entryIds);
      if (catalogText(entry?.kind, 80) !== "repository") continue;
      const repository = catalogText(entry?.repository, 140);
      if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9._-]{1,100}$/i.test(repository)
        || /\/(?:\.|\.\.)$|\.git$/i.test(repository)) throw new Error("Invalid GitHub repository.");
      entries.push({
        id, kind: "repository", repository,
        title: catalogText(entry?.title, 120), description: catalogText(entry?.description, 500),
      });
    }

    if (!section.entries.length || entries.length) {
      sections.push({ id, kind: "repositories", title: catalogText(section.title, 120), entries });
    }
  }
  if (!sections.length) throw new Error("The catalog has no supported recommendation sections.");
  return sections;
}

export function parseRecommendations(data: unknown): Recommendation[] {
  if (!Array.isArray(data)) throw new Error("The bundled recommendations must be an array.");
  const used = new Set<string>();
  return data.map((value: unknown) => {
    const row = record(value);
    const fields = [row?.id, row?.title, row?.description, row?.category];
    if (!row || !fields.every((field) => typeof field === "string" && field.trim())) {
      throw new Error("A recommendation is missing its title, category or description.");
    }
    const [id, title, description, category] = fields as string[];
    if (used.has(id)) throw new Error(`Duplicate recommendation ID: ${id}`);
    used.add(id);
    if (row.kind === "skill") {
      const skill = record(row.skill);
      if (typeof skill?.sourceId === "string" && typeof skill.source === "string" && typeof skill.name === "string" &&
        skill.sourceId.trim() && skill.source.trim() && skill.name.trim()) {
        const { sourceId, source, name } = skill;
        return { id, title, description, category, kind: "skill", skill: { sourceId, source, name } };
      }
    }
    if (row.kind === "tool" && typeof row.url === "string") {
      const url = new URL(row.url);
      if (url.protocol === "https:" && !url.username && !url.password) {
        return { id, title, description, category, kind: "tool", url: url.href };
      }
    }
    throw new Error(`Invalid recommendation: ${id}`);
  });
}
