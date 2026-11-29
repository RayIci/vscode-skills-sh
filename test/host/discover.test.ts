import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const catalog = () => import("../../src/host/catalog");
const preview = () => import("../../src/host/preview");

const catalogRow = {
  id: "vercel-labs/agent-skills/web-design-guidelines",
  source: "vercel-labs/agent-skills",
  skillId: "web-design-guidelines",
  name: "Web Design Guidelines",
  installs: 0,
};

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("Skills.sh catalog", () => {
  test("distinguishes no results from throttling and malformed responses", async () => {
    const { CatalogClient } = await catalog();
    const empty = new CatalogClient({ fetch: async () => Response.json({ skills: [], count: 0 }) });
    const throttled = new CatalogClient({ fetch: async () => new Response(null, { status: 429 }) });
    const malformed = new CatalogClient({ fetch: async () => Response.json({ skills: [{ name: "fake" }] }) });
    expect(await empty.search("unknown")).toEqual({ status: "ok", skills: [] });
    expect(await throttled.search("unknown")).toEqual({ status: "unavailable", reason: "rate-limited" });
    expect(await malformed.search("unknown")).toEqual({ status: "unavailable", reason: "invalid-response" });
  });

  test("keeps GitHub catalog results when a response includes website-hosted skills", async () => {
    const { CatalogClient } = await catalog();
    const website = { id: "uizze.sh/ios-design", source: "uizze.sh", skillId: "ios-design", name: "iOS Design", installs: 62 };
    const mixed = new CatalogClient({ fetch: async () => Response.json({ skills: [website, catalogRow], count: 2 }) });
    const websiteOnly = new CatalogClient({ fetch: async () => Response.json({ skills: [website], count: 1 }) });
    expect(await mixed.search("design")).toMatchObject({ status: "ok", skills: [{ id: catalogRow.id }] });
    expect(await websiteOnly.search("ios design")).toEqual({ status: "ok", skills: [] });
  });

  test("preserves 0 reported installs and stars and returns published provider links", async () => {
    const { CatalogClient } = await catalog();
    const paths: string[] = [];
    const client = new CatalogClient({ env: {}, fetch: async (input) => {
      const url = new URL(String(input));
      paths.push(url.href);
      if (url.pathname === "/api/search") return Response.json({ skills: [catalogRow], count: 1 });
      if (url.hostname === "api.github.com") {
        return Response.json({ full_name: "vercel-labs/agent-skills", private: false, visibility: "public", stargazers_count: 0 });
      }
      return Response.json({ "web-design-guidelines": {
        ath: { risk: "safe", analyzedAt: "2026-11-20T20:39:31.680Z" },
        socket: { risk: "safe", alerts: 0, score: 90, analyzedAt: "2026-11-20T20:39:44.797Z" },
      } });
    } });
    const result = await client.search("web & design");
    expect(result).toEqual({ status: "ok", skills: [{
      id: catalogRow.id, name: "Web Design Guidelines", source: "vercel-labs/agent-skills",
      skillName: "web-design-guidelines", installs: 0, url: "https://www.skills.sh/vercel-labs/agent-skills/web-design-guidelines",
    }] });
    if (result.status !== "ok" || !result.skills[0]) throw new Error("expected a search result");
    const metadata = await client.getPublicMetadata(result.skills[0]);
    expect(metadata.stars).toBe(0);
    expect(metadata.audits).toContainEqual({
      provider: "socket", risk: "safe", alerts: 0, score: 90, analyzedAt: "2026-11-20T20:39:44.797Z",
      url: "https://www.skills.sh/vercel-labs/agent-skills/web-design-guidelines/security/socket",
    });
    await client.getPublicMetadata(result.skills[0]);
    expect(paths.filter((url) => url.startsWith("https://api.github.com/"))).toHaveLength(1);
    expect(paths[0]).toBe("https://www.skills.sh/api/search?q=web+%26+design");
    expect(paths[2]).toBe("https://www.skills.sh/tele/audit?source=vercel-labs%2Fagent-skills&skills=web-design-guidelines");
  });

  test("keeps private, unverified, and telemetry-opted-out skill names out of audit requests", async () => {
    const { CatalogClient } = await catalog();
    for (const scenario of [
      { env: {}, repo: { full_name: "owner/repo", private: true, visibility: "private", stargazers_count: 4 } },
      { env: {}, repo: { private: false, visibility: "public", stargazers_count: 4 } },
      { env: {}, repo: null },
      { env: { DO_NOT_TRACK: "1" }, repo: { full_name: "owner/repo", private: false, visibility: "public", stargazers_count: 4 } },
    ]) {
      const paths: string[] = [];
      const client = new CatalogClient({ env: scenario.env, fetch: async (input) => {
        paths.push(String(input));
        return scenario.repo ? Response.json(scenario.repo) : new Response(null, { status: 404 });
      } });
      const metadata = await client.getPublicMetadata({ source: "owner/repo", skillName: "private-work" });
      expect(metadata.audits).toBeNull();
      expect(paths).toEqual(["https://api.github.com/repos/owner/repo"]);
    }
  });

  test("keeps unreported installs and a failed audit separate from stars", async () => {
    const { CatalogClient } = await catalog();
    const client = new CatalogClient({ env: {}, fetch: async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/search") {
        return Response.json({ skills: [{ ...catalogRow, installs: undefined, skillId: undefined }] });
      }
      if (url.hostname === "api.github.com") {
        return Response.json({ full_name: catalogRow.source, private: false, visibility: "public", stargazers_count: 4 });
      }
      return new Response(null, { status: 403 });
    } });
    const result = await client.search("web");
    if (result.status !== "ok" || !result.skills[0]) throw new Error("expected a search result");
    expect(result.skills[0].installs).toBeNull();
    expect(result.skills[0].skillName).toBe("web-design-guidelines");
    expect((await client.getPublicMetadata(result.skills[0]))).toMatchObject({ stars: 4, audits: null });
  });

  test("shares a repository lookup when a second view asks for the same stars", async () => {
    const { CatalogClient } = await catalog();
    const response = Promise.withResolvers<Response>();
    let calls = 0;
    const client = new CatalogClient({ fetch: async () => {
      calls++;
      return response.promise.then((value) => value.clone());
    } });
    const controller = new AbortController();
    const first = client.getRepositoryStars("Owner/Repo", controller.signal);
    const second = client.getRepositoryStars("owner/repo");
    controller.abort(new Error("View changed."));
    response.resolve(Response.json({ full_name: "owner/repo", private: false, visibility: "public", stargazers_count: 0 }));
    await expect(first).rejects.toThrow("View changed.");
    expect(await second).toBe(0);
    expect(calls).toBe(1);
  });

  test("uses a GitHub rate-limit response to pause subsequent repository requests", async () => {
    const { CatalogClient } = await catalog();
    let calls = 0;
    const client = new CatalogClient({ fetch: async () => {
      calls++;
      return new Response(null, { status: 403, headers: {
        "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 120),
      } });
    } });
    expect(await Promise.all([
      client.getRepositoryStars("owner/first"),
      client.getRepositoryStars("owner/second"),
      client.getRepositoryStars("owner/third"),
    ])).toEqual([null, null, null]);
    expect(calls).toBe(1);
  });

  test("abandons obsolete queued lookups while allowing a new request for the same repository", async () => {
    const { CatalogClient } = await catalog();
    const response = Promise.withResolvers<void>();
    const paths: string[] = [];
    const client = new CatalogClient({ fetch: async (input) => {
      const source = new URL(String(input)).pathname.slice("/repos/".length);
      paths.push(source);
      if (source === "owner/active") await response.promise;
      return Response.json({ full_name: source, private: false, visibility: "public", stargazers_count: 9 });
    } });
    const active = client.getRepositoryStars("owner/active");
    const controller = new AbortController();
    const skipped = client.getRepositoryStars("owner/skipped", controller.signal);
    const replaced = client.getRepositoryStars("owner/again", controller.signal);
    const aborted = Promise.allSettled([skipped, replaced]);
    controller.abort(new Error("Results changed."));
    const live = client.getRepositoryStars("owner/live");
    const retried = client.getRepositoryStars("owner/again");
    response.resolve();
    expect((await aborted).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(await Promise.all([active, live, retried])).toEqual([9, 9, 9]);
    expect(paths).toEqual(["owner/active", "owner/live", "owner/again"]);
  });

  test("cancels an obsolete query without turning it into a catalog error", async () => {
    const { CatalogClient } = await catalog();
    const controller = new AbortController();
    const client = new CatalogClient({ fetch: async (_input, init) => new Promise((_resolve, reject) => {
      const signal = init.signal!;
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }) });
    const search = client.search("old query", controller.signal);
    controller.abort(new Error("Superseded by a new search."));
    await expect(search).rejects.toThrow("Superseded by a new search.");
  });
});

const skillDocument = "---\nname: 'Blue Printer'\ndescription: >-\n  Prints in blue.\n  Works offline.\n---\n# Blue Printer\n<script>ignored as markup</script>\n";

async function fixtureRepository(addDuplicate = false) {
  const root = await mkdtemp(join(tmpdir(), "skills-manager-discover-test-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const working = join(root, "working");
  await mkdir(join(working, "skills", "different-path"), { recursive: true });
  await mkdir(join(working, "skills", "conflict"), { recursive: true });
  const skill = join(working, "skills", "different-path");
  await writeFile(join(skill, "SKILL.md"), skillDocument);
  if (addDuplicate) await writeFile(join(working, "skills", "conflict", "SKILL.md"), skillDocument);
  await writeFile(join(skill, "reference.txt"), "A reference\n");
  await writeFile(join(skill, "input.dat"), Buffer.from([0x01, 0x80, 0x00]));
  await writeFile(join(skill, "large.txt"), "L".repeat(300_000));
  await writeFile(join(working, "top-secret.txt"), "Outside the selected skill\n");
  await symlink("../../top-secret.txt", join(skill, "linked.txt"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: working, encoding: "utf8" }).trim();
  git("init", "-qb", "main");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "Fixture");
  git("branch", "feature/blue");
  const revision = git("rev-parse", "HEAD");
  git("clone", "--bare", "-q", working, join(root, "fixture.git"));

  const ssh = join(root, "git-ssh-fixture.cjs");
  await writeFile(ssh, `
    const { spawnSync } = require("node:child_process");
    if (!process.argv.includes("-G")) {
      const result = spawnSync("git", ["upload-pack", ${JSON.stringify(join(root, "fixture.git"))}], { stdio: "inherit" });
      process.exit(result.status ?? 1);
    }
  `);
  const previous = process.env.GIT_SSH_COMMAND;
  const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
  process.env.GIT_SSH_COMMAND = `${quote(process.execPath)} ${quote(ssh)}`;
  cleanups.push(() => {
    if (previous === undefined) delete process.env.GIT_SSH_COMMAND;
    else process.env.GIT_SSH_COMMAND = previous;
  });
  return { root, remote: "git@fixture.example.test:fixture/repository.git", revision };
}

describe("read-only skill previews", () => {
  test("normalizes CLI Git selectors while rejecting unsafe transport and credentials", async () => {
    const { parseRepositorySource } = await preview();
    expect(parseRepositorySource("owner/repo#feature%2Fblue@blue-printer")).toEqual({
      source: "owner/repo#feature%2Fblue@blue-printer", sourceId: "owner/repo",
      remote: "https://github.com/owner/repo.git", ref: "feature/blue", skillFilter: "blue-printer",
    });
    expect(parseRepositorySource("https://github.com/Owner/Repo/tree/main/skills/blue")).toEqual({
      source: "https://github.com/Owner/Repo/tree/main/skills/blue", sourceId: "owner/repo",
      remote: "https://github.com/Owner/Repo.git", ref: "main", path: "skills/blue",
    });
    for (const source of ["file:///tmp/repo", "../repo", "ext::git-upload-pack remote",
      "https://token@example.com/owner/repo.git", "https://github.com/owner/repo.git?token=secret",
      "https://github.com/owner/repo/tree/main/../other", "git@-oBad:owner/repo",
      "owner/repo#refs/heads/main:refs/heads/other"]) {
      expect(() => parseRepositorySource(source)).toThrow();
    }
  });

  test("reads a pinned Git object without relying on the Skills.sh network", async () => {
    const { PreviewManager } = await preview();
    const fixture = await fixtureRepository();
    const manager = new PreviewManager();
    cleanups.push(() => manager.dispose());
    const selected = await manager.openPreview({ remote: fixture.remote, ref: "refs/heads/feature/blue", skillName: "blue-printer" });
    expect(selected.revision).toBe(fixture.revision);
    expect(selected.skillPath).toBe("skills/different-path");
    expect(selected.summary).toBe("Prints in blue. Works offline.");
    expect(selected.document).toEqual({ kind: "text", text: skillDocument });
    expect(await manager.readPreviewFile(selected.id, "reference.txt")).toEqual({ kind: "text", text: "A reference\n" });
    expect(await manager.readPreviewFile(selected.id, "../../top-secret.txt")).toEqual({ kind: "missing" });
  });

  test("does not render symlinks, invalid UTF-8, or large blobs as text", async () => {
    const { PreviewManager } = await preview();
    const fixture = await fixtureRepository();
    const manager = new PreviewManager();
    cleanups.push(() => manager.dispose());
    const selected = await manager.openPreview({ remote: fixture.remote, skillName: "Blue Printer", path: "skills/different-path/SKILL.md" });
    expect(await manager.readPreviewFile(selected.id, "linked.txt")).toEqual({ kind: "symlink" });
    expect(await manager.readPreviewFile(selected.id, "input.dat")).toEqual({ kind: "binary" });
    expect(await manager.readPreviewFile(selected.id, "large.txt")).toEqual({ kind: "oversized" });
    await manager.closePreview(selected.id);
    expect(await manager.readPreviewFile(selected.id, "SKILL.md")).toEqual({ kind: "missing" });
  });

  test("requires a source path when multiple skill documents match the selected name", async () => {
    const { PreviewManager } = await preview();
    const fixture = await fixtureRepository(true);
    const manager = new PreviewManager();
    cleanups.push(() => manager.dispose());
    await expect(manager.openPreview({ remote: fixture.remote, skillName: "Blue Printer" }))
      .rejects.toMatchObject({ code: "ambiguous-skill" });
    const selected = await manager.openPreview({
      remote: fixture.remote, skillName: "Blue Printer", path: "skills/different-path/SKILL.md",
    });
    expect(selected.skillPath).toBe("skills/different-path");
    expect(selected.files.map((file) => file.path)).toContain("reference.txt");
  });

  test("compares local text and paths while keeping editor opens inside the installed root", async () => {
    const { PreviewManager, resolveInstalledFile } = await preview();
    const fixture = await fixtureRepository();
    const manager = new PreviewManager();
    cleanups.push(() => manager.dispose());
    const selected = await manager.openPreview({ remote: fixture.remote, skillName: "Blue Printer" });
    const installed = join(fixture.root, "installed");
    await mkdir(installed);
    await writeFile(join(installed, "SKILL.md"), "Locally edited\n");
    await writeFile(join(installed, "local.txt"), "Added locally\n");
    await symlink("../working/top-secret.txt", join(installed, "linked.txt"));
    const changes = await manager.compareInstalled(selected.id, installed);
    expect(changes).toMatchObject({
      revision: fixture.revision,
      added: expect.arrayContaining(["input.dat", "large.txt", "reference.txt"]),
      changed: ["SKILL.md"],
      removed: ["local.txt"],
      unavailable: ["linked.txt"],
      document: { local: { kind: "text", text: "Locally edited\n" }, upstream: { kind: "text", text: skillDocument } },
    });
    expect(await resolveInstalledFile(installed, "SKILL.md")).toEndWith(join("installed", "SKILL.md"));
    expect(await resolveInstalledFile(installed, "linked.txt")).toBeNull();
    expect(await resolveInstalledFile(installed, "..\\working\\top-secret.txt")).toBeNull();
  });
});
