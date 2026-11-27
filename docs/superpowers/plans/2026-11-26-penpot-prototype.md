# Penpot Prototype Implementation Plan

> **For agentic workers:** Use Superpowers `executing-plans` or `subagent-driven-development` to carry out the checks and design sections below.

**Goal** — Design and verify the v1 Skills Manager in editable local Penpot.

**Architecture** — A full-page editor webview uses shared tabs, a results list and detail pane, and a dedicated install review. Design flows with Penpot boards and click targets. Map repeated controls to shadcn/ui Base UI components for implementation.

**Tech stack** — Penpot 2.19.5, local Penpot MCP, shadcn/ui Base UI component patterns.

**Spec** — [VS Code Skills Manager v1](../specs/2026-11-26-vscode-skills-manager-design.md)

## Global constraints

- Design in the local Penpot file before building extension code.
- Show the editor toolbar launch affordance and the in-webview navigation.
- Use example skills from the workspace lockfile. Use OpenSpec and Plannotator as sample recommendations.
- Export to `design/penpot/skills-manager.penpot` for Git history.

## First pass — Editor shell and skill installation

- [x] Build a 1200 × 760 editor view with Discover, Installed, Saved, and Recommendations tabs. Use an understated dark theme that fits a desktop editor and keep one primary action in each view.
- [x] Create Discover, Search results, and Review boards. Show the selected skill's source and a sample `SKILL.md` preview beside the results. Link the initial view to example search results and the results to the review.
- [x] Create workspace and global install reviews with agent selection, an install summary, and a path back to the skill. Link both to an Installed success state for their selected scope.
- [x] Give Installed, Saved, and Recommendations representative landing views. Verify the tab links and both installation paths against their Penpot interaction targets.
- [x] Render the Discover and install boards to check text fit and hierarchy. Save the named Penpot version **Wireframe · Discover and install**.

## Revisions before export

- [x] Show sample Skills.sh install counts and GitHub repository stars on each clickable skill row.
- [x] Add a skill summary, audit view with sample provider results, and file tree with selectable files.
- [x] Link the workspace and global update counters to their scoped Installed views. Show a state with zero updates and no counters.
- [x] Check the revised skill links and zero-update state.
- [x] Visually review the updated file inspector before export.
- [x] Add both cross-scope installation flows. Show existing scope and agents, review the new target, and confirm both installations.
- [x] Add graphite-blue and light-blue Discover previews for palette comparison.
- [x] Choose the blue-accented palette for the Light and Dark overrides.
- [x] Build and verify the Discover theme menu and all three choices. The default follows VS Code, represented by the dark editor in this prototype.
- [x] Apply the blue-accented palette and theme control across the remaining boards. Check the default state and Light override in rendered Discover boards.
- [x] Export the editable file for Git history with Penpot's native archive writer. Verify the archive manifest, revision 13, 37 boards, and the links for theme switching, updates, file inspection, audit, and both cross-scope installs. [Native Penpot file format](https://help.penpot.app/user-guide/export-import/penpot-file-format/)

## Remaining prototype flows

- [ ] Add Installed scope filters, update inspection, and removal.
- [ ] Add live repository bookmarks, collections, batch preview, name collisions, and retry after partial failure.
- [ ] Add recommendation filters and the skill and tool detail paths.
- [ ] Add a narrow editor group, light-theme review, and the no-workspace, multi-root, loading, empty, and failure states.
