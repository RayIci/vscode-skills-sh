import { expect, test } from "bun:test";
import seed from "../../catalog/v1.json";
import { parseRecommendationCatalog } from "../../src/shared/recommendations";

const feed = {
  schemaVersion: 1,
  sections: [{ id: "featured", kind: "repositories" as const, title: "Skill repositories", entries: [{
    id: "superpowers", kind: "repository" as const, title: "Superpowers",
    description: "Planning, debugging, and verification.", repository: "obra/superpowers",
  }] }],
};

function storage() {
  const values = new Map<string, unknown>();
  return {
    get(key: string) { return values.get(key); },
    async update(key: string, value: unknown) { values.set(key, structuredClone(value)); },
  };
}

test("returns the bundled catalog when the first request is offline", async () => {
  const { RecommendationsCatalog } = await import("../../src/host/recommendations");
  const catalog = new RecommendationsCatalog(storage(), { fetch: async () => { throw new Error("offline"); } });
  const bundled = catalog.read();
  expect(bundled.sections).toEqual(parseRecommendationCatalog(seed));
  expect(await catalog.refresh()).toEqual(bundled);
});

test("persists a validated update and revalidates it with its ETag after an hour", async () => {
  const { RecommendationsCatalog } = await import("../../src/host/recommendations");
  const state = storage();
  let now = 100_000;
  const catalog = new RecommendationsCatalog(state, {
    now: () => now,
    fetch: async (target, options) => {
      expect(String(target)).toBe("https://raw.githubusercontent.com/RayIci/vscode-skills-sh/main/catalog/v1.json");
      expect(options?.redirect).toBe("error");
      expect(options?.credentials).toBe("omit");
      return Response.json(feed, { headers: { etag: '"catalog-1"' } });
    },
  });
  expect((await catalog.refresh()).sections).toEqual(feed.sections);
  let requests = 0;
  const reopened = new RecommendationsCatalog(state, {
    now: () => now,
    fetch: async (_target, options) => {
      requests++;
      expect(new Headers(options?.headers).get("If-None-Match")).toBe('"catalog-1"');
      return new Response(null, { status: 304 });
    },
  });
  expect(reopened.read().sections).toEqual(feed.sections);
  await reopened.refresh();
  expect(requests).toBe(0);
  now += 60 * 60 * 1_000;
  expect((await reopened.refresh()).sections).toEqual(feed.sections);
  expect(requests).toBe(1);
});

test("retains the last good catalog through incompatible and oversized updates", async () => {
  const { RecommendationsCatalog } = await import("../../src/host/recommendations");
  let now = 100_000;
  let response = Response.json(feed);
  const catalog = new RecommendationsCatalog(storage(), { now: () => now, fetch: async () => response });
  expect((await catalog.refresh()).sections).toEqual(feed.sections);
  now += 60 * 60 * 1_000;
  response = Response.json({ ...feed, schemaVersion: 2 });
  expect((await catalog.refresh()).sections).toEqual(feed.sections);
  now += 60 * 60 * 1_000;
  response = new Response(" ".repeat(512 * 1_024 + 1) + JSON.stringify({ ...feed, sections: [{ ...feed.sections[0], entries: [] }] }));
  expect((await catalog.refresh()).sections).toEqual(feed.sections);
});
