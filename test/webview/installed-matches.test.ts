import { expect, test } from "bun:test";
import type { InstalledSkill, SkillRef } from "../../src/shared/contracts";
import { matchesInstalledSkill } from "../../src/shared/skill-identity";

const skill: SkillRef = {
  name: "sample", source: "https://github.com/owner/repo.git", sourceId: "owner/repo",
};
const installed: InstalledSkill = {
  name: "local-sample", renamedFrom: "sample", status: "tracked", path: "/skills/local-sample",
  scope: { kind: "global" }, source: "owner/repo", sourceId: "owner/repo", sourceType: "github",
  sourceUrl: null, agents: [], agentIds: [],
  lockEntry: { source: "owner/repo", sourceType: "github", ref: "v1", skillPath: "skills/sample/SKILL.md" },
};

test("matches installed files by repository, original skill name, and explicit selectors", () => {
  expect(matchesInstalledSkill(skill, installed)).toBe(true);
  expect(matchesInstalledSkill({ ...skill, ref: "v1", path: "skills/sample" }, installed)).toBe(true);
  expect(matchesInstalledSkill({ ...skill, path: "skills/sample/SKILL.md" }, installed)).toBe(true);
  expect(matchesInstalledSkill({ ...skill, path: "skills" }, installed)).toBe(true);
  expect(matchesInstalledSkill({ ...skill, path: "skills/sam" }, installed)).toBe(false);
  expect(matchesInstalledSkill({ ...skill, path: "skills/sample" }, { ...installed, lockEntry: undefined })).toBe(false);
  expect(matchesInstalledSkill({ ...skill, ref: "v2" }, installed)).toBe(false);
  expect(matchesInstalledSkill({ ...skill, path: "other/sample" }, installed)).toBe(false);
  expect(matchesInstalledSkill({ ...skill, name: "local-sample" }, installed)).toBe(false);
  expect(matchesInstalledSkill(skill, { ...installed, sourceId: "someone-else/repo" })).toBe(false);
  expect(matchesInstalledSkill(skill, { ...installed, sourceId: undefined })).toBe(false);
  expect(matchesInstalledSkill(skill, { ...installed, status: "missing" })).toBe(false);
  expect(matchesInstalledSkill(skill, { ...installed, path: null })).toBe(false);
});
