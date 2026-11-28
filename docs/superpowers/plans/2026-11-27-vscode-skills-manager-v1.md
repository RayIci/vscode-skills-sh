# VS Code Skills Manager v1 Implementation Plan

> **For agentic workers** Apply Superpowers `executing-plans` or `subagent-driven-development` when implementing this plan. The checkboxes track implementation.

**Goal** — Deliver an installable desktop VS Code extension for discovering, viewing, saving, and managing agent skills.

**Architecture** — One webview per window sends validated requests to the extension host. The host uses the pinned Skills CLI for repository listing and installed-skill management, Git for read-only remote file previews, and VS Code storage for saved items and preferences.

**Tech stack** — Bun, TypeScript, React, Vite, shadcn/ui on Base UI, VS Code Extension API, Git, Skills CLI 1.9.1 on Node 22.20 or newer.

**Inputs** — [Approved v1 spec](../specs/2026-11-26-vscode-skills-manager-design.md) · [Editable Penpot design](../../../design/penpot/skills-manager.penpot) · [CLI compatibility results](../../research/skills-cli-1.9.1-compatibility.md) · [Discovery and preview research](../../research/skills-sh-discovery-and-preview.md)

## Global constraints

- Target local desktop VS Code with local filesystem workspaces. Use a VS Code 1.105 baseline for implementation and run the release checks against the minimum supported version and current Stable.
- VS Code owns the editor tab, launch command, clipboard, and local editor actions. The webview owns the full-page custom interface. Follow the Penpot blue palettes for explicit overrides and VS Code theme tokens for the default.
- Keep all subprocesses and requests in the host. Validate typed webview actions and string selectors, use argument arrays with no shell, and resolve workspace targets from the current window's folder registry. Let configured Git or CLI authentication handle repository access.
- Keep the CLI as the sole writer of both lockfiles. With terminal changes or a CLI failure, refresh from actual inventory and tracking. Use source, skill, agent, and scope as separate identities.
- Keep install and update operations available independently of Skills.sh search and metadata. Deploy a bundled recommendations catalog and ship tool recommendations as the final v1 feature.

## Review focus

- Two editor windows target the same global installation while the CLI returns exit zero for an absent skill. Serialize the operations and verify the postconditions in Task 4.
- An agent shares `.agents/skills`, is absent from the detected-agent list, or has a different global directory. Verify the effective destination and removal scope in Tasks 2 and 4.
- The selected folder is removed while a review is open, or switches between two folders with the same display name. Validate a stable folder URI again at confirmation in Task 3.
- A source changes between preview and installation, or a project lockfile contains a legacy or malformed entry. Refresh the preview or report tracking separately from the local files in Tasks 2–4.
- A private repository is reachable through local Git credentials while public metadata fails. Keep private source IDs out of Skills.sh and preserve local preview and installation in Task 3.

## Shared contracts and file boundaries

| Location | Responsibility |
| --- | --- |
| `package.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`, `components.json` | Extension manifest, pinned dependencies, builds, and the Base UI shadcn configuration. |
| `src/shared/contracts.ts`, `src/shared/protocol.ts` | Types and runtime validation across the host and webview boundary. |
| `src/extension.ts`, `src/host/panel.ts` | Registration, webview lifecycle, message dispatch, and VS Code desktop capabilities. |
| `src/host/cli/runner.ts`, `src/host/cli/skills.ts`, `src/host/cli/locks.ts` | Bundled executable, versioned parsers, and read-only lock decoding. |
| `src/host/catalog.ts`, `src/host/preview.ts` | Catalog metadata, short-lived Git snapshots, file reads, and update comparisons. |
| `src/host/operations.ts`, `src/host/collections.ts`, `src/host/saved.ts` | Scoped mutations, collection resolution, and persisted saved items. |
| `src/webview/` | React views, shadcn components, theme tokens, and webview state. |
| `test/fixtures/`, `scripts/` | CLI transcripts, temporary Git fixtures, VS Code integration runner, and VSIX packaging. |

Use a discriminated `Scope` of `{ kind: 'workspace', folderUri: string }` or `{ kind: 'global' }`. A `SkillRef` carries a normalized source identity and exact CLI source argument, upstream skill name, and optional ref and repo-relative path. An `InstalledSkill` carries a scoped install name, nullable path, reported agent display names mapped to IDs where unambiguous, tracking status, and optional lock entry. A reviewed `InstallRequest` carries exact skill and agent IDs, scope, and acknowledgement for confirmed replacements. Return per-skill outcomes of `installed`, `skipped`, `failed`, or `tracking-failed` with scope and reason. Use a host-issued preview ID for changes, path selections, installs, updates, and removals. Each ID is scoped to the panel, subject, and reviewed choices. Convert errors to readable messages with retry or edit where appropriate. Use cancellation and request IDs so stale search responses cannot replace fresh results.

## Task 1 — Webview shell and theme

**Files** — `package.json`, `tsconfig.json`, `vite.config.ts`, `components.json`, `src/extension.ts`, `src/host/panel.ts`, `src/shared/protocol.ts`, `src/webview/App.tsx`, `src/webview/theme.css`, `test/webview/shell.test.tsx`, `test/extension/panel.test.ts`, `scripts/test-extension.ts`.

- [ ] Set up `scripts/test-extension.ts` to start a temporary profile with the VS Code desktop test runner. Add a failing `opensOnePanelFromBothEntryPoints` test and run `bun run test:extension`. Assert the toolbar and Command Palette invoke the same `skillsManager.open` command and repeated calls reveal the existing panel. Add view tests for remount, keyboard tab movement, and theme changes that preserve the active tab and filters. Use `bun run test` for Bun unit tests and keep desktop-only cases in the VS Code runner.
- [ ] Implement `activate(context)` and `openManager()` using `createWebviewPanel`, an `editor/title` contribution, extension-only `localResourceRoots`, `asWebviewUri`, and a restrictive content security policy. Build host output to `dist/extension.cjs` and webview assets under `dist/webview/`. Package assets locally. Initialize the four tabs and narrow layout with Base UI variants. Store theme overrides through `globalState` and keep view state with `acquireVsCodeApi().setState`.
- [ ] Verify `bun run typecheck`, `bun run test`, and `bun run test:extension`. Open the prototype and the Extension Development Host side by side for the wide and narrow views. Check Match VS Code under light, dark, and high contrast. Commit the shell.

## Task 2 — Skills CLI adapter and packaged runtime

**Files** — `src/shared/contracts.ts`, `src/host/cli/{runner,skills,locks}.ts`, `scripts/stage-extension.ts`, `test/cli/skills.test.ts`, `test/fixtures/skills-1.9.1/`.

- [ ] Add failing CLI contract tests for scoped add/list/check/update/remove, non-JSON repository enumeration with plugin names, progress on stderr, ANSI output, exit 1 with updates, 0 with no removal, malformed JSON, project lock versions 1 and 2, and the default and XDG global lock paths. Use a temporary user profile, two folders, and a deterministic Git fixture that host tests can share. Assert `add --list` creates neither lockfile. Include a fixture with Codex installed into the shared directory but absent from the agent inventory.
- [ ] Implement `runSkills(args, { cwd, signal })`, `listRepository(source)`, `listInstalled(scope)`, `check(scope)`, `add(request)`, `update(scope, name)`, `remove(scope, name, agentIds?)`, `readTracking(scope)`, and `getSupportedAgents()`. Preflight the configured or PATH-resolved Node with the package floor and exact CLI version. Resolve Git on the same host. Read agent capabilities from the package's public API in the supported Node runtime. Keep parsing pinned to 1.9.1. Treat a check with exit 1 according to its parsed individual results and missing or untracked items according to the inventory. For `add`, parse stdout JSON even when the exit code is nonzero and keep diagnostics separate. Decode both lock formats without writing them. Report invalid or incomplete output as unavailable instead of treating it as empty inventory.
- [ ] Verify `bun test test/cli` with Node 22.20 and a newer Node. Stage the pinned CLI, dependencies, and license notices with the VSIX using the Bun lockfile. Run the staged CLI from a path containing spaces with npm registry access disabled, from a fixture workspace. Commit the adapter and staging script.

## Task 3 — Discover, inspect, and install

**Files** — `src/host/{catalog,preview,operations}.ts`, `src/webview/{Discover,SkillReview,InstallReview}.tsx`, `test/host/discover.test.ts`, `test/extension/install.test.ts`.

- [ ] Add failing tests for an empty search versus a failed search, successful fixture repository listing during catalog outage, optional metrics and audit providers, and safe reading of a regular file blob. Assert a private or unverified source does not trigger public audit lookup and a symlink or invalid UTF-8 is not rendered as a file. In `installsReviewedSkillIntoSelectedFolder`, confirm a specific agent and assert the CLI inventory, lock, and install result agree. Close and reopen a workspace with two equal-named folders and invalidate a removed folder before confirming.
- [ ] Implement `search(query, signal)`, `getPublicMetadata(skill)`, `openPreview(skill)`, `readPreviewFile(previewId, relativePath)`, and `confirmInstall(reviewId)`. Validate the pinned CLI's anonymous catalog response format and distinguish zero metrics from unavailable metrics. Use the GitHub repository response to confirm public visibility before looking up published audits and provide a provider link when available. Parse repository listing in the CLI adapter and attach verified source file paths from a short-lived Git object snapshot. Read regular blobs at a known revision and render Markdown as inert text. Use the exact reviewed source selector and install names for the CLI. Show destination, agent paths, shared readers, conflicting sources, and the explicit copy command before confirmation. Global installs work with no folder open. Recheck original folder identity immediately before a project operation. Report a vanished skill as refreshable and distinguish files present without tracking.
- [ ] Run `bun test test/host/discover.test.ts` and `bun run test:extension`. In the Development Host install one catalog skill and one from a compatible repository identified by URL. Verify displayed summary, counts, audit, file tree and copy command, and compare inventory and lock to terminal output. Smoke-test listing and preview with an authorized private repository through existing host credentials. Commit the discovery-to-install flow.

## Task 4 — Installed, updates, and removal

**Files** — `src/host/{operations,preview}.ts`, `src/host/mutation-lock.ts`, `src/webview/{Installed,UpdateReview,RemoveReview}.tsx`, `test/host/operations.test.ts`, `test/extension/installed.test.ts`.

- [ ] Add failing tests for an existing terminal install, both orders of cross-scope install, twin updates/removals, a skipped or disappeared skill, and an update when preview is unavailable. Assert two host processes cannot overlap mutations against the same canonical global or project lock path and can overlap against different roots. Include a shared-directory partial removal with and without a detectable retaining agent, and a remove command that exits 0 with the install still present.
- [ ] Implement `getInventory(scope)`, `checkUpdates(scope)`, `previewUpdate(scope, name)`, `applyUpdate(reviewId)`, and `removeInstall(reviewId)`. Resolve the real workspace and global lock paths for an OS-visible lock under the extension's local storage, so its extension hosts serialize operations that share a lock. Hold it from preflight inventory to reconciliation, with bounded waits and stale-owner handling. Use the same protection for Task 3 installs. Invalidate reviews when scope, lock identity, installed contents for a destructive operation, or effective agent targets change. Build the Installed view from CLI inventory with agent/scope filters and both copies. Show scoped positive update counters and unread checks as unavailable. Preview `SKILL.md` and changed paths at named revisions. Open local files with VS Code after an explicit action. Surface local edits before updates and removal. Confirm the effective removal scope and use agent-specific remove only when a separate target and reliably detected remaining reader preserve the promised copy. Reconcile every result against refreshed inventory and tracking.
- [ ] Run `bun test test/host/operations.test.ts` and `bun run test:extension`. Install from a terminal, check for an upstream change on the fixture, review and apply it in the extension, and remove one scope while retaining the other. Commit skill management.

## Task 5 — Saved items and collections

**Files** — `src/host/{saved,collections}.ts`, `src/webview/{Saved,Collection,CollectionInstall}.tsx`, `test/host/collections.test.ts`, `test/extension/saved.test.ts`.

- [ ] Add failing tests for persistence after reopening VS Code, later additions to a bookmarked repository, a repeated exact skill versus same-name entries from different sources, replacement conflict in the chosen scope, unresolved repository entries, and retry preserving original destination and agent IDs. Assert a batch with one failure persists the successful outcome and attempts only failed items on retry.
- [ ] Implement `readSaved()`, `applySavedAction(action)`, `previewCollection(id, scope)`, `installCollection(reviewId)`, and `retryCollectionItem(resultId, itemId)`. Persist a versioned schema in `globalState`. Add or remove favorites and repository bookmarks, add or remove collection entries, rename and delete collections, and allow one item or the full selection to be installed. Resolve live repositories each time a preview opens. Combine and deduplicate exact skills, require a source choice per collision, and only queue selected explicit skills. Use the same review and mutation lock as individual installation. Allow valid selections to continue when a repo or skill fails to resolve. Report successes, skips, and failures separately.
- [ ] Run `bun test test/host/collections.test.ts` and `bun run test:extension`. Confirm one preview resolves both live repositories and individual skills, partial results match each scope's CLI inventory, and favorites survive reopen. Commit Saved and collections.

## Task 6 — Recommendations

**Files** — `src/data/recommendations.json`, `src/host/recommendations.ts`, `src/webview/Recommendations.tsx`, `test/fixtures/recommendations.json`, `test/host/recommendations.test.ts`.

- [ ] Add failing tests for category filtering, empty catalog, and a skill recommendation opening the same review and save paths as Discover. Add a tool fixture for OpenSpec and Plannotator and test that a user event opens their validated official HTTPS links. Assert future entries can be added by editing the bundled data file.
- [ ] Implement `listRecommendations(category?)`. Validate title, description, category, and a discriminated skill or tool entry. Build the categorized list and skill review path first. Add tool entries and their external-link interaction last. Use an empty production list until curated content is supplied. Keep the Penpot examples in fixtures.
- [ ] Run `bun test test/host/recommendations.test.ts` and `bun run test:extension`. Verify both fixture paths in the development build. Commit recommendations.

## Task 7 — Release verification and VSIX

**Files** — `scripts/test-extension.ts`, `scripts/package-extension.ts`, `.vscodeignore`, `README.md`, `docs/testing/v1-release-checks.md`.

- [ ] Add a packaging smoke test that opens the built VSIX, checks that the production CLI and runtime dependencies are present, and verifies the manifest activates both entry points. Run package checks against the staged artifact on supported platforms. Check that dev fixtures, test state, local credentials, and design infrastructure are absent from the VSIX.
- [ ] Implement `bun run package` using the pinned `@vscode/vsce` tooling. Build a local VSIX, install it in a disposable VS Code profile, and run the approved spec's release checks. Record Node and Git requirements, configurability when VS Code cannot find Node, supported platforms, and the actual build and install commands.
- [ ] Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test`, `bun run test:extension`, and `bun run package` from a clean checkout. Verify Git-backed CLI behavior and both lockfiles, cross-window serialization, light/dark/high-contrast modes, keyboard behavior, both editor entry points, and a narrow editor. Commit release documentation and tooling. Deliver the `.vsix` as the local release artifact.
