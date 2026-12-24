import { expect, test } from "bun:test";
import entries from "../fixtures/recommendations.json";
import { parseRecommendationCatalog, parseRecommendations } from "../../src/shared/recommendations";

const superpowers = { id: "superpowers", kind: "repository" as const, title: "Superpowers",
  description: "Planning and verification.", repository: "obra/superpowers" };
const emil = { id: "emil", kind: "repository" as const, title: "Emil Kowalski",
  description: "Animation and UI polish.", repository: "emilkowalski/skills" };
const repositorySection = { id: "featured", kind: "repositories" as const, title: "Skill repositories", entries: [superpowers, emil] };

test("keeps repository order while skipping future sections and entries", () => {
  const future = { id: "future", kind: "future-kind" };
  expect(parseRecommendationCatalog({
    schemaVersion: 1,
    sections: [
      { ...future, entries: [future] },
      { ...repositorySection, entries: [superpowers, future, emil], futureField: true },
    ],
  })).toEqual([repositorySection]);
});

test("accepts an explicitly empty repository section", () => {
  const section = { ...repositorySection, entries: [] };
  expect(parseRecommendationCatalog({ schemaVersion: 1, sections: [section] })).toEqual([section]);
});

test("rejects incompatible versions and catalogs with only unfamiliar sections", () => {
  expect(() => parseRecommendationCatalog({ schemaVersion: 2, sections: [repositorySection] })).toThrow();
  expect(() => parseRecommendationCatalog({ schemaVersion: 1, sections: [{ id: "future", kind: "future-kind" }] })).toThrow();
});

test("rejects invalid repository references and duplicate identifiers", () => {
  const invalidSources = ["https://example.com/obra/superpowers", "obra/superpowers#dev", "obra/..", "obra/superpowers/subfolder"];
  for (const repository of invalidSources) {
    const sections = [{ ...repositorySection, entries: [{ ...superpowers, repository }] }];
    expect(() => parseRecommendationCatalog({ schemaVersion: 1, sections })).toThrow();
  }
  const duplicateEntry = { ...repositorySection, entries: [superpowers, { ...emil, id: superpowers.id }] };
  expect(() => parseRecommendationCatalog({ schemaVersion: 1, sections: [duplicateEntry] })).toThrow();
  expect(() => parseRecommendationCatalog({ schemaVersion: 1, sections: [repositorySection, repositorySection] })).toThrow();
});

test("accepts an empty catalog and validates skill and tool fixtures", () => {
  expect(parseRecommendations([])).toEqual([]);
  const [skill, planning, review] = parseRecommendations(entries);
  expect(skill).toMatchObject({ kind: "skill", category: "Design", skill: { name: "impeccable" } });
  expect(planning).toMatchObject({ kind: "tool", url: "https://openspec.dev/docs/installation" });
  expect(review).toMatchObject({ kind: "tool", url: "https://docs.plannotator.ai/" });
});

test("rejects unsafe documentation targets and duplicate IDs", () => {
  const tool = entries[1]!;
  expect(() => parseRecommendations([{ ...tool, url: "command:example" }])).toThrow();
  expect(() => parseRecommendations([{ ...tool, url: "https://person:password@example.invalid" }])).toThrow();
  expect(() => parseRecommendations([tool, tool])).toThrow(/Duplicate/);
});
