import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function createSkillRepositoryFixture(contents: "skills" | "empty" | "invalid" = "skills") {
  const root = await mkdtemp(join(tmpdir(), "skills CLI fixture "));
  const profile = join(root, "profile");
  const workspace = join(root, "project");
  const otherWorkspace = join(root, "other project");
  const repository = join(root, "repository");
  const remote = join(root, "repository.git");
  const temporaryFiles = join(root, "temporary files");
  const source = "https://skills-fixture.invalid/fixtures/repository.git";
  const env = {
    ...process.env,
    // The CLI uses the active agent when placing updates. Model Codex in every test environment.
    AI_AGENT: "codex",
    HOME: profile,
    USERPROFILE: profile,
    APPDATA: join(profile, "AppData", "Roaming"),
    TMPDIR: temporaryFiles,
    TMP: temporaryFiles,
    TEMP: temporaryFiles,
    CODEX_HOME: join(profile, ".codex"),
    XDG_CONFIG_HOME: join(profile, "config"),
    XDG_DATA_HOME: join(profile, "data"),
    XDG_CACHE_HOME: join(profile, "cache"),
    XDG_STATE_HOME: "",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(profile, "gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: `url.${pathToFileURL(remote).href}.insteadOf`,
    GIT_CONFIG_VALUE_0: source,
    GIT_CONFIG_KEY_1: "protocol.file.allow",
    GIT_CONFIG_VALUE_1: "always",
    GIT_AUTHOR_DATE: "2026-11-27T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-11-27T12:00:00Z",
  };
  function git(args: string[], cwd = repository) {
    return execFileSync("git", [
      "-c", "user.name=Skills fixture",
      "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false",
      ...args,
    ], { cwd, env, encoding: "utf8", timeout: 15_000 }).trim();
  }
  async function writeSkill(name: string, revision: number) {
    const directory = join(repository, "skills", name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "SKILL.md"), [
      "---", `name: ${name}`, "description: Test skill for the Skills CLI", "---",
      "", `# Revision ${revision}`, "",
    ].join("\n"));
  }
  try {
    await Promise.all([profile, workspace, otherWorkspace, repository, temporaryFiles].map((path) => mkdir(path)));
    git(["init", "--quiet", "--initial-branch=main"]);
    git(["init", "--quiet"], workspace);
    git(["init", "--quiet"], otherWorkspace);
    if (contents === "skills") {
      await Promise.all([writeSkill("cli-fixture", 1), writeSkill("companion", 1)]);
      await mkdir(join(repository, ".claude-plugin"));
      await writeFile(join(repository, ".claude-plugin", "plugin.json"), JSON.stringify({
        name: "example-plugin",
        skills: ["./skills/companion"],
      }));
    } else if (contents === "invalid") {
      const directory = join(repository, "skills", "invalid");
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "SKILL.md"), "---\nname: invalid\n---\n\n# Missing description\n");
    }
    git(["add", "."]);
    git(["commit", "--quiet", "--allow-empty", "-m", "Original skills"]);
    git(["clone", "--quiet", "--bare", pathToFileURL(repository).href, remote]);
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  return {
    source, root, profile, workspace, otherWorkspace, env,
    commit: git(["rev-parse", "HEAD"]),
    async publishUpdate() {
      await writeSkill("cli-fixture", 2);
      git(["add", "."]);
      git(["commit", "--quiet", "-m", "Update cli-fixture"]);
      git(["push", "--quiet", remote, "main"]);
      return git(["rev-parse", "HEAD"]);
    },
    dispose: () => rm(root, { recursive: true, force: true }),
  };
}
