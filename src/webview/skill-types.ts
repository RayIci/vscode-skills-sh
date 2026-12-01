import type { Scope, SkillRef } from "../shared/contracts";
import type { CatalogSkill } from "../host/catalog";

export function skillKey(skill: SkillRef) {
  return JSON.stringify([skill.sourceId, skill.ref ?? null, skill.name]);
}

export interface SkillSelection {
  ref: SkillRef;
  title?: string;
  summary?: string;
  catalog?: CatalogSkill;
  repositoryUrl?: string;
  destinationHint?: "global" | "workspace";
  existingInstallation?: { scope: Scope; agents: string[] };
  viewSource?: boolean;
}
