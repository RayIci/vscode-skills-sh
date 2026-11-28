import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

const sandbox = await mkdtemp(join(tmpdir(), "skills-manager-extension-"));
try {
  const output = join(sandbox, "tests.cjs");
  const result = await Bun.build({
    entrypoints: [resolve("test/extension/panel.test.ts")],
    target: "node",
    format: "cjs",
    external: ["vscode"],
    naming: "tests.cjs",
    outdir: sandbox,
  });
  if (!result.success) throw new Error(result.logs.join("\n"));
  const workspace = join(sandbox, "workspace");
  await mkdir(workspace);
  await runTests({
    extensionDevelopmentPath: resolve(process.env.SKILLS_VSCODE_TEST_EXTENSION ?? "."),
    extensionTestsPath: output,
    cachePath: process.env.SKILLS_VSCODE_TEST_CACHE ?? join(tmpdir(), "skills-manager-vscode"),
    ...(process.env.SKILLS_VSCODE_EXECUTABLE
      ? { vscodeExecutablePath: process.env.SKILLS_VSCODE_EXECUTABLE }
      : { version: process.env.SKILLS_VSCODE_TEST_VERSION ?? "1.105.0" }),
    launchArgs: [workspace, "--user-data-dir", join(sandbox, "profile"), "--extensions-dir", join(sandbox, "extensions"), "--disable-gpu", "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes"],
  });
} finally {
  await rm(sandbox, { recursive: true, force: true });
}
