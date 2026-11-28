import { expect, test } from "bun:test";
import entries from "../fixtures/recommendations.json";
import { parseRecommendations } from "../../src/shared/recommendations";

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
