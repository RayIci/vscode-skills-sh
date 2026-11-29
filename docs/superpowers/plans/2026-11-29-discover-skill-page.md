# Discover skill page implementation plan

> For agentic workers, apply Superpowers executing-plans and test-driven-development.

**Goal** — Open skills from Discover and keep skill actions on the full file page.

**Architecture** — Discover owns the current result, page navigation, and saved state for its result indicators. The full skill page uses the existing host operations for favorites, collections, audits, and install review.

**Tech stack** — Penpot, React, TypeScript, Base UI shadcn/ui, Bun, and Playwright.

**Spec** — [Discover and the full skill page](../specs/2026-11-29-discover-skill-page-design.md)

## Global constraints

Design in local Penpot and export the editable file before editing the extension. Continue to use the Skills CLI for installs.

## Review focus

- Back from file review restores the selected catalog preview and keyboard focus.
- Favorite indicators follow successful save and remove operations and reflect changes made in Saved when returning to Discover.
- Collection creation works with zero existing collections. A skill already present in a collection cannot be added twice.
- Audit and install review remain reachable on the full page in a narrow editor.

## Tasks

- [x] Update the Discover preview and repository result boards, the full skill page, the collection picker, and the saved state in local Penpot. Verify the links and export the editable file.
- [x] In `scripts/test-webview.ts`, exercise opening the page, auditing, returning to a search, toggling the filled star, and adding the skill to an existing and a new collection. Run the updated smoke test before implementing those behaviors.
- [x] Update `Discover.tsx`, `SkillReview.tsx`, and `discover.css`. Use the existing `readSaved` and `save` requests and the `collection.entry.add` and `collection.create` host actions.
- [x] Run type checks, Bun tests, and browser checks. Build the VSIX from the verified UI.
