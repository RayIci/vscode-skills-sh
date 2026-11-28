import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, open, readFile, rm, stat, type FileHandle } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import type { AgentInfo } from "../../shared/contracts";

const CLI_VERSION = "1.9.1";
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const SHARED_PROJECT = ".agents/skills";
// The public API's universal flag describes the project directory in 1.9.1.
const SEPARATE_GLOBAL = new Set(["antigravity", "antigravity-cli"]);

export interface CommandOptions {
  cwd?: string;
  signal?: AbortSignal;
}

export interface CommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface SkillsRunner {
  readonly environment: Readonly<NodeJS.ProcessEnv>;
  readonly home: string;
  preflight(signal?: AbortSignal): Promise<void>;
  runSkills(args: readonly string[], options?: CommandOptions): Promise<CommandResult>;
  getSupportedAgents(signal?: AbortSignal): Promise<AgentInfo[]>;
  getDetectedAgents(options?: CommandOptions): Promise<string[]>;
}

export interface RunnerOptions {
  extensionPath?: string;
  cliPath?: string;
  nodePath?: string;
  env?: NodeJS.ProcessEnv;
}

function runChild(
  executable: string, args: readonly string[], env: NodeJS.ProcessEnv, options: CommandOptions,
  stdout: FileHandle, stderr: FileHandle,
) {
  options.signal?.throwIfAborted();
  return new Promise<number | null>((resolveExit, reject) => {
    const useProcessGroup = process.platform !== "win32";
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env,
      detached: useProcessGroup,
      shell: false,
      stdio: ["ignore", stdout.fd, stderr.fd],
      windowsHide: true,
    });
    let failure: unknown;

    function stop(reason: unknown) {
      if (failure !== undefined) return;
      failure = reason;
      if (!child.pid) return;
      if (useProcessGroup) {
        try {
          process.kill(-child.pid, "SIGKILL");
          return;
        } catch {
          // The process group can exit before cancellation reaches it.
        }
      }
      child.kill("SIGKILL");
    }
    function abort() {
      stop(options.signal?.reason ?? new DOMException("Command cancelled", "AbortError"));
    }
    child.on("error", (error) => { failure ??= error; });
    child.on("close", (exitCode) => {
      options.signal?.removeEventListener("abort", abort);
      if (failure !== undefined) {
        reject(failure);
        return;
      }
      resolveExit(exitCode);
    });
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
  });
}

async function command(executable: string, args: readonly string[], env: NodeJS.ProcessEnv, options: CommandOptions) {
  options.signal?.throwIfAborted();
  // The child gets regular descriptors even on hosts where Node cannot
  // classify the socket pairs used by child_process for its stream pipes.
  const directory = await mkdtemp(join(tmpdir(), "skills-manager-"));
  const outputPath = join(directory, "stdout");
  const errorPath = join(directory, "stderr");
  let stdout: FileHandle | undefined;
  let stderr: FileHandle | undefined;
  try {
    stdout = await open(outputPath, "w", 0o600);
    stderr = await open(errorPath, "w", 0o600);
    const exitCode = await runChild(executable, args, env, options, stdout, stderr);
    const [outputStat, errorStat] = await Promise.all([stdout.stat(), stderr.stat()]);
    if (outputStat.size + errorStat.size > MAX_OUTPUT_BYTES) throw new Error("The Skills CLI produced too much output.");
    const [output, errors] = await Promise.all([readFile(outputPath, "utf8"), readFile(errorPath, "utf8")]);
    options.signal?.throwIfAborted();
    return { exitCode, stdout: output, stderr: errors };
  } finally {
    await Promise.allSettled([stdout?.close(), stderr?.close()]);
    await rm(directory, { recursive: true, force: true });
  }
}

async function isExecutable(path: string) {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function findExecutable(name: string, directories: string[]) {
  const executable = process.platform === "win32" ? `${name}.exe` : name;
  for (const directory of directories) {
    const candidate = join(directory, executable);
    if (await isExecutable(candidate)) return candidate;
  }
}

function meetsNodeFloor(raw: string) {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(raw.trim());
  return !!match && (Number(match[1]) > 22 || Number(match[1]) === 22 && Number(match[2]) >= 20);
}

function agentInfo(value: unknown, home: string): AgentInfo[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("The Skills CLI returned an invalid agent list.");
  const seen = new Set<string>();
  return value.map((agent: unknown) => {
    if (!isRecord(agent) || !nonempty(agent.id) || seen.has(agent.id) || !nonempty(agent.name)
      || !nonempty(agent.projectSkillsDir) || !nullableString(agent.globalSkillsDir) || typeof agent.universal !== "boolean") {
      throw new Error("The Skills CLI returned an invalid agent list.");
    }
    seen.add(agent.id);
    const sharesGlobalDirectory = agent.universal && !!agent.globalSkillsDir && !SEPARATE_GLOBAL.has(agent.id);
    return {
      id: agent.id,
      displayName: agent.name,
      projectPath: agent.projectSkillsDir,
      globalPath: sharesGlobalDirectory ? join(home, ".agents", "skills") : agent.globalSkillsDir,
      declaredGlobalPath: agent.globalSkillsDir ?? undefined,
      sharesProjectDirectory: agent.projectSkillsDir === SHARED_PROJECT,
      sharesGlobalDirectory,
    };
  });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function cleanTerminalOutput(value: string) {
  return stripVTControlCharacters(value).replace(/\r\n/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}

export function cleanDiagnostic(value: string) {
  return cleanTerminalOutput(value)
    .replace(/(https?:\/\/)[^/\s?#@]+@/gi, "$1")
    .replace(/(ssh:\/\/)[^/:\s?#@]+:[^/\s?#@]+@/gi, "$1");
}

export function createSkillsRunner(options: RunnerOptions = {}): SkillsRunner {
  const environment = {
    ...process.env,
    ...options.env,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    DO_NOT_TRACK: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  const pathKey = process.platform === "win32"
    ? Object.keys(environment).find((key) => key.toLowerCase() === "path") ?? "PATH"
    : "PATH";
  const pathDirectories = (environment[pathKey as keyof typeof environment] ?? "").split(delimiter)
    .map((path) => path.replace(/^"(.*)"$/, "$1")).filter(isAbsolute);
  const env: NodeJS.ProcessEnv = { ...environment, [pathKey]: pathDirectories.join(delimiter) };
  const home = resolve((process.platform === "win32" ? env.USERPROFILE : env.HOME) || homedir());
  const configuredNode = options.nodePath?.trim() || undefined;
  let runtime: { node: string; cli: string } | undefined;
  let agents: AgentInfo[] | undefined;

  async function findRuntime(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (runtime) return runtime;
    if (configuredNode && !isAbsolute(configuredNode)) {
      throw new Error("Set Skills Manager’s Node path to an absolute path to a local executable.");
    }
    const node = configuredNode ?? await findExecutable("node", pathDirectories);
    if (!node || !await isExecutable(node)) {
      throw new Error("Node.js was not found. Set the Skills Manager Node path to Node.js 22.20.0 or later.");
    }
    const version = await command(node, ["--version"], env, { signal });
    if (version.exitCode !== 0 || !meetsNodeFloor(version.stdout)) {
      throw new Error("Skills Manager requires Node.js 22.20.0 or later. Check the configured Node path.");
    }
    const git = await findExecutable("git", pathDirectories);
    if (!git || (await command(git, ["--version"], env, { signal })).exitCode !== 0) {
      throw new Error("Git was not found on the local extension host PATH.");
    }
    let cli: string;
    try {
      cli = options.cliPath
        ? resolve(options.cliPath)
        : options.extensionPath
          ? join(options.extensionPath, "node_modules", "skills", "bin", "cli.mjs")
          : createRequire(join(process.cwd(), "package.json")).resolve("skills/bin/cli.mjs");
      await access(cli, constants.R_OK);
    } catch {
      throw new Error("The bundled Skills CLI is missing. Reinstall the Skills Manager extension.");
    }
    const cliVersion = await command(node, [cli, "--version"], env, { signal });
    if (cliVersion.exitCode !== 0 || cliVersion.stdout.trim() !== CLI_VERSION) {
      throw new Error(`Skills Manager requires the bundled Skills CLI ${CLI_VERSION}. Reinstall the extension.`);
    }
    runtime = { node, cli };
    return runtime;
  }

  async function readAgentData(action: "supported" | "detected", options: CommandOptions) {
    const { node, cli } = await findRuntime(options.signal);
    const entry = createRequire(cli).resolve("skills");
    const result = await command(node, [
      "--input-type=module", "--eval",
      [
        "const { getSupportedAgents, detectAgents } = await import(process.argv[1]);",
        "const agents = process.argv[2] === 'supported' ? getSupportedAgents() : (await detectAgents({ cwd: process.cwd() })).agents;",
        "process.stdout.write(JSON.stringify(agents));",
      ].join(" "),
      pathToFileURL(entry).href, action,
    ], env, options);
    if (result.exitCode !== 0) throw new Error("Could not load the bundled Skills CLI agent list.");
    try {
      return JSON.parse(result.stdout) as unknown;
    } catch {
      throw new Error("The Skills CLI returned invalid agent data.");
    }
  }

  return {
    environment: env,
    home,
    async preflight(signal) {
      await findRuntime(signal);
    },
    async runSkills(args, commandOptions = {}) {
      const { node, cli } = await findRuntime(commandOptions.signal);
      const result = await command(node, [cli, ...args], env, commandOptions);
      return { ...result, stderr: cleanDiagnostic(result.stderr) };
    },
    async getSupportedAgents(signal) {
      signal?.throwIfAborted();
      if (agents) return agents;
      agents = agentInfo(await readAgentData("supported", { signal }), home);
      return agents;
    },
    async getDetectedAgents(commandOptions = {}) {
      const result = await readAgentData("detected", commandOptions);
      if (!Array.isArray(result)) throw new Error("The Skills CLI returned invalid agent detection data.");
      return result.map((agent: unknown) => {
        if (!isRecord(agent) || !nonempty(agent.id)) throw new Error("The Skills CLI returned invalid agent detection data.");
        return agent.id;
      });
    },
  };
}
