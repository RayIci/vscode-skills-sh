# Recommendations catalog implementation plan

> Use the Superpowers executing-plans, test-driven-development, and verification-before-completion skills.

**Goal** — Publish repository recommendations independently of the extension and install a checked selection through the existing review.

**Architecture** — The extension host validates and caches a versioned JSON feed published from the public default branch. The webview loads the catalog and lists repository skills when the user opens a picker. The install review receives the selected references and retains its current review and mutation behavior.

**Spec** — [Recommendations catalog design](../specs/2026-12-24-recommendations-catalog-design.md)

## 1. Penpot follow-up

The local Docker backend cannot start because this Windows environment cannot run WSL. The user approved implementing and reviewing the interface in the browser first. The editable Penpot design still needs to reflect the implemented UI.

- [ ] Update the existing Discover viewport board to reflect the verified behavior with pending GitHub star counts in offscreen rows.
- [ ] Update the Recommendations board and add a repository picker board showing the row actions, selection count, dialog steps, and overflow in a narrow editor.
- [ ] Export the editable design to `design/penpot/skills-manager.penpot` and verify the edited boards are recoverable from the export.

## 2. Versioned feed

- [x] Add failing parser tests in `test/webview/recommendations.test.ts` for `schemaVersion: 1`, ordered sections, unknown kinds, invalid known fields, duplicate IDs, and an explicitly empty repository section.
- [x] Run `bun test test/webview/recommendations.test.ts` and confirm the new cases fail before implementation.
- [x] Add repository types and `parseRecommendationCatalog(data: unknown)` in `src/shared/recommendations.ts`. Preserve the bundled skill and tool parser. Add the seven approved repositories to `catalog/v1.json` and use the same file for the bundled fallback.
- [x] Add a host loader in `src/host/recommendations.ts` and wire it to the Recommendations action. Read only the fixed GitHub HTTPS URL with a bounded response, timeout, and optional ETag. Cache validated responses locally and return the bundled seed when there is no usable cache. Test offline startup, 304, invalid update, stale refresh, and preserved cache.
- [x] Run the targeted parser and loader tests.

Validate the public endpoint after a feed merge and before a Marketplace release enables the reader.

## 3. Recommendations and repository picker

- [x] Add failing cases in `scripts/test-webview.ts` for a repository row, a live skill list, checked defaults, deselection before review, loading retry, empty list, and over-limit selection. Keep the existing bundled skill and tool tests.
- [x] Run `bun run test:webview` and confirm the new cases fail before implementation.
- [x] Render repository sections in `src/webview/Recommendations.tsx`. Add a picker step in the existing install dialog flow and pass only selected `SkillRef` values into the review. Reuse the host's listing and install validation. Restore selection on Back and focus on close.
- [x] Run the webview suite, type check, Bun suite, and the Windows VS Code extension-host test. Check the dialog at standard, narrow, and short editor sizes with a long list. Verify keyboard focus when a catalog refresh removes an entry.

## 4. Saved sync

- [x] Preserve the current Saved schema and key. Register only the Saved key with VS Code Settings Sync at activation.
- [x] Reload Saved on focus after sync when the user has no collection editor or install dialog open. The browser test delivers a remote collection while Saved is already open and verifies that the local one remains visible.
- [x] Run the local persistence and sync fixture tests, and record the real two-device test in the release checks. [Sync research](../../research/recommendations-catalog-and-saved-sync.md)
