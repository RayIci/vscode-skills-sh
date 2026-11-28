import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, readlink, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";

const code = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch (error) {
    if (code(error) !== "ENOENT" || dirname(absolute) === absolute) throw error;
  }
  try {
    const target = await readlink(absolute);
    return await canonicalPath(resolve(dirname(absolute), target));
  } catch (error) {
    if (code(error) !== "ENOENT" && code(error) !== "EINVAL") throw error;
  }
  return join(await canonicalPath(dirname(absolute)), basename(absolute));
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return code(error) !== "ESRCH";
  }
}

async function tickets(directory: string, own: string) {
  const entries = await readdir(directory);
  return (await Promise.all(entries.map(async (name) => {
    const match = /^(\d+)-[\da-f-]+\.ticket$/.exec(name);
    if (!match || name === own) return;
    const path = join(directory, name);
    if (!processIsAlive(Number(match[1]))) {
      await rm(path, { force: true });
      return;
    }
    try {
      const value = Number(await readFile(path, "utf8"));
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("The selected skills destination has an invalid operation lock.");
      return { name, value };
    } catch (error) {
      if (code(error) !== "ENOENT") throw error;
    }
  }))).filter((entry) => entry !== undefined);
}

/** Each process publishes a ticket before entering the critical section. */
export async function withMutationLock<T>(
  storageDirectory: string,
  trackingPath: string,
  operation: () => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  const identity = await canonicalPath(trackingPath);
  const directory = join(storageDirectory, createHash("sha256").update(identity).digest("hex"));
  await mkdir(directory, { recursive: true });
  const name = `${process.pid}-${randomUUID()}.ticket`;
  const path = join(directory, name);
  const temporary = join(directory, `.${name}`);
  const deadline = performance.now() + (options.timeoutMs ?? 15_000);
  try {
    // Zero marks a contender choosing its turn. Unique ticket paths let waiters
    // clear dead owners without deleting a successor's lock.
    await writeFile(temporary, "0", { flag: "wx" });
    await rename(temporary, path);
    const chosen = (await tickets(directory, name)).reduce((max, entry) => Math.max(max, entry.value), 0) + 1;
    await writeFile(temporary, String(chosen), { flag: "wx" });
    await rename(temporary, path);
    for (;;) {
      const waiting = (await tickets(directory, name)).some(({ name: other, value }) =>
        value === 0 || value < chosen || (value === chosen && other < name));
      if (!waiting) return await operation();
      if (performance.now() >= deadline) {
        throw new Error("This skills destination is busy in another operation. Try again when it finishes.");
      }
      await setTimeout(40);
    }
  } finally {
    await Promise.all([rm(path, { force: true }), rm(temporary, { force: true })]);
  }
}
