import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import manifest from "../package.json";
import { stageExtension } from "./stage-extension";

const project = resolve(".");
const staged = await mkdtemp(join(tmpdir(), "skills-manager package "));
const vsce = join(project, "node_modules", "@vscode", "vsce", "vsce");
const output = resolve(process.argv[2] ?? `dist/${manifest.name}-${manifest.version}.vsix`);

function run(executable: string[], cwd: string) {
  const result = Bun.spawnSync(executable, { cwd, stdin: "ignore", stdout: "inherit", stderr: "inherit" });
  if (!result.success) throw new Error(`${executable[0]} failed with status ${result.exitCode}.`);
}

try {
  const included = await stageExtension(project, staged);
  const smoke = Bun.spawnSync(["node", "dist/runtime/node_modules/skills/bin/cli.mjs", "--version"], { cwd: staged });
  if (!smoke.success || smoke.stdout.toString().trim() !== manifest.dependencies.skills) {
    throw new Error("The staged VSIX could not start its pinned Skills CLI.");
  }
  run(["node", vsce, "package", "--no-dependencies", "--allow-missing-repository", "--skip-license", "--out", output], staged);
  console.log(`Packaged Skills CLI ${manifest.dependencies.skills} with ${included.length - 1} runtime dependencies.`);
} finally {
  await rm(staged, { recursive: true, force: true });
}
