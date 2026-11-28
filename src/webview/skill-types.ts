import type { SkillRef } from "../shared/contracts";
import type { CatalogSkill } from "../host/catalog";

export interface SkillSelection {
  ref: SkillRef;
  title?: string;
  summary?: string;
  catalog?: CatalogSkill;
  destinationHint?: "global" | "workspace";
}
