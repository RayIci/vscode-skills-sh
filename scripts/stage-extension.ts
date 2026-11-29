import { cp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import manifest from "../package.json";

interface RuntimePackage {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
}

export async function stageExtension(project: string, stage: string) {
  const artifacts = [
    "dist/extension.cjs", "dist/webview/webview.js", "dist/webview/webview.css", "media", "README.md", "CHANGELOG.md",
  ];
  for (const artifact of artifacts) {
    const target = join(stage, artifact);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(project, artifact), target, { recursive: true });
  }

  const modules = await realpath(join(project, "node_modules"));
  const runtime = join(stage, "dist", "runtime");
  const packages = new Set<string>();
  const copied = new Set<string>();

  async function include(name: string, basedOn: string): Promise<RuntimePackage> {
    const locate = createRequire(basedOn);
    let root = dirname(locate.resolve(name));
    let definition: RuntimePackage | undefined;
    while (root.startsWith(modules + "/") || process.platform === "win32" && root.startsWith(modules + "\\")) {
      try {
        const candidate = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as RuntimePackage;
        if (candidate.name === name) {
          definition = candidate;
          break;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      root = dirname(root);
    }
    if (!definition) throw new Error(`Could not locate runtime package ${name}.`);
    const target = join(runtime, "node_modules", ...name.split("/"));
    if (!copied.has(target)) {
      copied.add(target);
      await mkdir(dirname(target), { recursive: true });
      await cp(root, target, {
        dereference: true,
        recursive: true,
        filter: (entry) => !relative(root, entry).split(process.platform === "win32" ? "\\" : "/").includes("node_modules"),
      });
      packages.add(name);
      for (const child of Object.keys(definition.dependencies ?? {})) {
        if (!copied.has(join(runtime, "node_modules", ...child.split("/")))) {
          await include(child, join(root, "package.json"));
        }
      }
    }
    return definition;
  }

  const skills = await include("skills", join(project, "package.json"));
  if (skills.version !== manifest.dependencies.skills) throw new Error("The staged Skills CLI version does not match the manifest.");
  const { devDependencies, scripts, packageManager, ...packageManifest } = manifest;

  await writeFile(join(stage, "package.json"), JSON.stringify({
    ...packageManifest,
    dependencies: { skills: skills.version },
    files: [...manifest.files, "dist/runtime/**"],
  }, null, 2) + "\n");
  return [...packages];
}
