import { createInterface } from "node:readline";
import { Readable } from "node:stream";

const urlFile = Bun.file(new URL("./.mcp-url", import.meta.url));
const endpoint = URL.parse((await urlFile.text().catch(() => "")).trim());
const key = endpoint?.searchParams.get("userToken");

if (
  endpoint?.origin !== "http://127.0.0.1:9001" ||
  endpoint.pathname !== "/mcp/stream" ||
  endpoint.username ||
  endpoint.password ||
  endpoint.hash ||
  !key ||
  !/^[A-Za-z0-9_.-]+$/.test(key)
) {
  console.error("Save your local Penpot MCP URL in design/penpot/.mcp-url.");
  process.exit(1);
}

const proxy = Bun.spawn(
  [
    process.execPath,
    "x",
    "--bun",
    "mcp-remote@0.17.1",
    endpoint.href,
    "--allow-http",
    "--transport",
    "http-only",
  ],
  { stdin: "inherit", stdout: "inherit", stderr: "pipe" },
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => proxy.kill(signal));
}

for await (const line of createInterface({ input: Readable.fromWeb(proxy.stderr) })) {
  console.error(line.replaceAll(key, "[redacted]"));
}

process.exit(await proxy.exited);
