import type { InstalledSkill, SkillRef } from "./contracts";

export const MAX_INSTALL_SKILLS = 50;

export function sanitizeInstallName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^[.\-]+|[.\-]+$/g, "").slice(0, 255) || "unnamed-skill";
}

export function matchesInstalledSkill(skill: SkillRef, item: InstalledSkill) {
  if (!item.path || item.status === "missing" || item.sourceId !== skill.sourceId) return false;
  const { ref, skillPath, skillName } = item.lockEntry ?? {};
  const originalName = item.renamedFrom ?? skillName;
  const nameMatches = originalName ? originalName === skill.name : sanitizeInstallName(item.name) === sanitizeInstallName(skill.name);
  return nameMatches && (!skill.ref || skill.ref === ref) && matchesSkillPath(skill.path, skillPath);
}

export function matchesSkillPath(requested?: string, installed?: string) {
  if (!requested) return true;
  if (!installed) return false;
  if (requested === installed) return true;
  if (requested.endsWith("/SKILL.md")) return requested.slice(0, -"/SKILL.md".length) === installed;
  return installed.startsWith(requested + "/");
}
