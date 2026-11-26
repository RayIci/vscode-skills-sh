# Local Penpot Setup Implementation Plan

> **For agentic workers:** Use Superpowers `executing-plans` or `subagent-driven-development` to carry out the steps below.

**Goal** — Run local Penpot and verify its MCP connection before creating the extension design.

**Architecture** — Use the version-matched Penpot services in Docker Compose. Publish the Penpot frontend on loopback and use its built-in proxy to reach the MCP container. The Codex and Claude Code project settings start a shared launcher that reads the personal Penpot URL from an ignored local file.

**Tech stack** — Penpot 2.19.5, Docker Compose, Bun, and the Streamable HTTP bridge.

**Spec** — [VS Code Skills Manager v1](../specs/2026-11-26-vscode-skills-manager-design.md)

## Global constraints

- Use local Penpot. Keep the stack reachable from the local machine.
- Preserve existing Docker volumes. Store passwords and personal MCP keys outside Git.
- Save the eventual editable design under `design/penpot/`. This setup phase ends before UI design.

## Setup and checks

- [x] Check for a reusable local Penpot deployment. The existing `penpot-local` volumes had no corresponding containers or Compose configuration. Start the isolated `vscode-skills-penpot` project with its own volumes.
- [x] Add the Compose file under `design/penpot/`. Pin Penpot and its MCP image to the same release. Persist PostgreSQL and design assets in named volumes.
- [x] Validate the Compose configuration and start the stack. Verify HTTP 200 on the sign-in page and an authenticated MCP response through the frontend proxy.
- [x] Enable the Penpot user's MCP integration. Configure the repository launcher for Codex and Claude Code. Verify tool discovery and use the browser plugin to inspect the active design.
- [x] Document the start and stop commands, the browser connection step, and the editable export path.

## Local operation

From the repository root, generate the local Compose secrets once for a new checkout:

```bash
(umask 077 && set -C && python3 -c 'import secrets; print("PENPOT_SECRET_KEY=" + secrets.token_urlsafe(64)); print("PENPOT_DATABASE_PASSWORD=" + secrets.token_urlsafe(32))' > design/penpot/.env)
```

Start or stop the services. The database and assets persist in Docker volumes.

```bash
docker compose -f design/penpot/compose.yaml up -d --wait
docker compose -f design/penpot/compose.yaml stop
```

Open [local Penpot](http://127.0.0.1:9001). This host keeps Penpot separate from cookies shared by apps on `localhost`. Sign in to a local account and enable **Integrations → MCP Server**. Paste the full URL into the Git-ignored `design/penpot/.mcp-url` file and set its permissions to owner-only with `chmod 600 design/penpot/.mcp-url`.

Open this repository in Codex or Claude Code with Bun on the client's PATH. Both project configurations load the URL through `design/penpot/mcp.ts`. After opening the target file, choose **MCP → Connect** in the Penpot editor toolbar. Keep the Penpot tab open while using MCP.

After designing, download the native editable file and save it under `design/penpot/` for Git history. [Penpot MCP and export research](../../research/penpot-local-mcp.md)
