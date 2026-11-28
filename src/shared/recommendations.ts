import type { SkillRef } from "./contracts";
import { record } from "./protocol";

interface Entry {
  id: string;
  title: string;
  description: string;
  category: string;
}

export type Recommendation = (Entry & { kind: "skill"; skill: SkillRef }) | (Entry & { kind: "tool"; url: string });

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
