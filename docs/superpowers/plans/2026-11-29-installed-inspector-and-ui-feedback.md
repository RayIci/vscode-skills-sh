# Installed inspector and UI feedback implementation plan

> Use Superpowers executing-plans or subagent-driven-development for implementation. Use test-driven-development for the behavior changes and verification-before-completion for the release checks.

**Goal** — Make Installed and Discover feel like the same skill manager, restore reliable GitHub star counts, standardize Back navigation, and design loading and motion across the app.

**Architecture** — Share the skill page and file inspector across the local and source views. Keep their data sources and scoped actions explicit. Reuse the current shadcn/ui Base UI controls, the VS Code theme tokens, and the existing Skills CLI operations.

**Tech stack** — Local Penpot, React, TypeScript, shadcn/ui Base UI, Bun, Playwright, and the VS Code extension host.

**Spec** — [Installed skill inspection and navigation](../specs/2026-11-29-installed-skill-inspector-design.md) and [Discover and the full skill page](../specs/2026-11-29-discover-skill-page-design.md).

## Request checklist

| Requested change | Completion check | Task |
| --- | --- | --- |
| Installed skill opens like a discovered skill | Shared tree, adjacent preview, same layout, visible installed status and scope, aligned scoped actions, and a both-scopes state | 4 |
| GitHub stars still missing | Reproduce the failing lookup in the packaged VS Code host, isolate the failure, and verify a real numeric count in the affected view | 1 and 3 |
| Back at the top left of Installed skill pages | Top-left **Back to Installed** returns to the same scope, filters, row, and scroll offset | 4 and 5 |
| Back in every view with a parent | Exercise each edge in the route checklist, including routes that start on another tab | 5 |
| Add designed motion | Review subtle motion at normal speed and with reduced motion enabled | 7 |
| Animated shadcn/ui skeletons | Delayed lists and detail loads show layout-shaped skeletons, then resolve to content, empty, or error states | 6 |

## Global constraints

- Revise the local Penpot design and export the editable file to `design/penpot/skills-manager.penpot` before implementing UI changes. Include the export in the implementation's Git history.
- Use Bun and the existing `base-nova` configuration. Use shadcn/ui Base UI components and the VS Code theme by default.
- Apply install, update, and removal through the existing Skills CLI review and confirmation flows. Use the selected copy's scope and workspace folder for each operation.
- Preserve the current working changes and run packaged verification in a disposable VS Code profile.

## Review focus

1. A stalled or cancelled metadata request can leave a row without stars after a rapid query change. Reproduce and test recovery in Task 3.
2. Skills can have the same name in different repositories or refs. Task 4 verifies that only matching copies show both scope badges and that each action targets the selected copy.
3. A skill opened from Saved, Recommendations, or another scope needs to return to its actual caller. Task 5 tests every parent route and the restored focus.
4. Slow responses, immediate responses, retries, empty lists, and errors should settle into the correct state. Task 6 tests all five outcomes.
5. Narrow editors and reduced motion can expose clipping, layout shifts, or controls that intercept clicks. Tasks 6–8 exercise those cases.

## Task 1 — Isolate the GitHub stars regression

**Read** `src/webview/Discover.tsx`, `src/webview/Installed.tsx`, `src/webview/SkillReview.tsx`, `src/host/actions.ts`, `src/host/catalog.ts`, and [GitHub star availability](../../research/github-star-availability.md).

- [x] Compare the current build with the available checkpoint `2054253` using the same public skill and the same VS Code host. Record the repository slug, view, and request outcome for a failing row. Start with a visible Discover row, its full page, and the matching installed row when available.
- [x] Trace the failing lookup from the rendered row through the webview bridge to GitHub. Record whether a request started, its sanitized response status or network error, and whether the numeric value reached the view. Keep credentials and private repository URLs out of the diagnostics.
- [x] Verify the known differences against that trace. The checkpoint requested metrics as catalog results arrived. Discover now requests metrics through an intersection observer, and Installed requests metrics for only the first 12 rows in its current view. The GitHub metadata transport is unchanged from that checkpoint. A successful request from a separate shell establishes API availability from that shell.
- [x] Write the confirmed cause and candidate fix into the existing research note. Keep the affected host's state explicit if the failure cannot be reproduced.

## Task 2 — Finish the Penpot revision

**Files** `design/penpot/skills-manager.penpot` and the installed inspector spec.

- [x] Refine the existing **Draft · Installed skill · Workspace** and **Draft · Installed skill · Global** boards. Add a both-scopes state and connect the selected Installed row directly to the shared inspector. Show the selected scope, opposite-scope action, and top-left Back at 1200 and 720 pixels.
- [x] Update the retraceable prototype paths in Task 5. Draw the loading states for catalog and repository lists, Installed inventory, skill files and preview, Saved, and Recommendations. Include a narrow view and a reduced-motion note.
- [x] Use Impeccable and shadcn when refining the layout. Record the motion treatments from Task 7 in the Penpot handoff. Verify the board links and export the editable design.

## Task 3 — Restore star counts

**Files** `src/host/catalog.ts`, `src/host/actions.ts`, `src/webview/Discover.tsx`, `src/webview/Installed.tsx`, `src/webview/SkillReview.tsx`, `src/webview/feedback.tsx`, `test/host/discover.test.ts`, and `scripts/test-webview.ts`. Update the shared protocol only if the proven fix requires a richer result.

- [x] Add a failing regression using the boundary identified in Task 1. Include a delayed successful count, numeric zero, a recoverable failure followed by success, a repeated repository across rows, and a visible Installed row beyond index 12. Exercise query changes or tab changes while a request is in flight.
- [x] Apply the smallest fix at the failing boundary. Use a bounded request queue for visible rows, deduplicate by repository identity, and honor GitHub retry information for a rate-limited request. Discover, full skill pages, and Installed must each settle into loading, a count, or a confirmed unavailable state. Keep the existing star icon and treat Skills.sh installs and GitHub stars as independent metrics.
- [x] Run `bun test test/host/discover.test.ts` and `bun run test:webview`. Then repeat Task 1 in the packaged host with a known public repository. Confirm GitHub's numeric response reaches both the originally affected view and its detail page.

## Task 4 — Share the skill page across Discover and Installed

**Files** `src/webview/SkillReview.tsx`, `src/webview/Installed.tsx`, `src/webview/Discover.tsx`, and their styles. Extract the common page and file tree into `src/webview/SkillInspector.tsx`. Reuse the host requests in `src/host/actions.ts` and preview validation in `src/host/preview.ts`. Add source-file editor opening to the host protocol as needed by the existing design.

- [x] Add browser fixtures for workspace-only, global-only, matching copies in both scopes, and two skills sharing a name with different sources. Open rows in each scope and confirm the skill page shows the same structural regions as Discover.
- [x] Let the shared inspector accept a file source, a selected file, a Back action, and contextual actions. Discover reads the Git snapshot. Installed loads the chosen copy's file tree and opens its local `SKILL.md` beside the tree by default. Use per-file **Open in VS Code** actions from the pending design. Installed opens the validated local file. Discover opens an approved snapshot as a read-only editor document. Keep the inspection state when returning from the VS Code editor.
- [x] Put the installed status next to the skill name. Show **Installed · Workspace** with the folder name, **Installed · Global**, or both, and keep the active copy explicit. A matching second copy is selectable from the inspector. Workspace-only offers **Install globally** and global-only offers **Install in workspace** when eligible. Put **Review update**, **Remove skill**, and the scope action in the aligned toolbar. Retain the agent and lockfile review for each mutation.
- [x] Test the correct scope in both directions, including updates and removal with two matching copies. Exercise a missing file, a fast switch between tree entries, and a path or link that fails the existing preview validation. Return with the top-left **Back to Installed** and verify the row and its inventory state are restored.

## Task 5 — Audit and apply top-left Back navigation

**Files** `src/webview/App.tsx`, `Discover.tsx`, `SkillReview.tsx`, `Installed.tsx`, `InstallReview.tsx`, `Saved.tsx`, and `Recommendations.tsx` in `src/webview/`. Add a small reusable Back button around the existing Base UI Button and Lucide ArrowLeft.

- [x] Enumerate the parent route for each screen below. Render the Back action before its content heading, align it to the left edge, and restore the invoking control on return. Keep form Cancel beside the submit action.

| Area | Views to exercise |
| --- | --- |
| Discover | Repository entry and results, narrow summary, full skill, audit, collection chooser, and create-collection form |
| Installed | Updates-only view, scoped skill page, both-copy selection, file and removal file review, update review, removal review, and outcomes where a parent exists |
| Install | Destination and agents, copied command, confirmation or conflict, and success or failure result, including cross-scope entry |
| Saved | Skill opened from a favorite, repository, collection, create/edit/delete, batch selection, review, outcome, and retry |
| Recommendations | Tool detail and skill opened from a category or list |

- [x] Audit the Back action in each listed screen. Exercise mouse and keyboard navigation in Chromium at 1200, 720, and 360 pixels. Check restored search text, category, scope, agent filters, selected file, scroll position, and the invoking control on representative routes.

## Task 6 — Add animated shadcn/ui skeletons

**Files** `src/webview/components/ui/skeleton.tsx`, loading branches in the seven webview modules above, relevant view styles, and `scripts/test-webview.ts`. Use the official Base UI variant. [shadcn/ui Skeleton](https://ui.shadcn.com/docs/components/base/skeleton)

- [x] Add delayed, fast, empty, and failed response fixtures. Assert that pending data shows a skeleton with the region marked `aria-busy`, then that busy clears on success, empty, or error. Exercise refresh with previously loaded data and cancellation on navigation.
- [x] Match the skeleton to each view. Use row-shaped placeholders for catalog, repository, Installed, Saved, recommendations, and collection lists. Use text, tree, and code-line placeholders for the summary, audit, and selected file. Use form-row placeholders for agent targets and collection preview. Use compact placeholders for unresolved count cells.
- [x] Reuse the shadcn pulse with theme-appropriate colors. Keep placeholders decorative and announce each loading region once to assistive technology. Keep the previous results visible while refreshing and avoid imposing an artificial wait on fast requests. Show a busy action indicator for install, update, and removal confirmations.
- [x] Compare placeholder and loaded layouts in light, dark, and Match VS Code modes. Use a static skeleton with reduced motion. Verify that tabbing skips placeholders and that errors expose a working retry.

## Task 7 — Add and review motion

**Files** `src/webview/theme.css`, `src/webview/components/ui/dropdown-menu.tsx`, and the scoped styles for mutation outcomes and selection feedback.

- [x] Use **find-animation-opportunities** to validate the list below against interaction frequency. Use **animate** for implementation and **review-animations** for the final pass. Reuse any existing easing token or use the skill's UI ease-out, `cubic-bezier(0.23, 1, 0.32, 1)`.

| Interaction | Purpose | Treatment |
| --- | --- | --- |
| Theme and workspace menus | Connect the menu to its trigger | Refine the existing anchored motion to 160ms, opacity and scale from 0.98 at Base UI's transform origin |
| Scoped install, update, or removal outcome | Make completion easy to locate | Fade in the result region over 140ms while the rest of the layout stays in place |
| Favorite and scope selection | Confirm the change immediately | Apply the selected state at once with a short 120ms color transition |

- [x] Keep keyboard navigation, Back, search typing, and file selection immediate. Test rapid toggle and Escape, click-through after menu close, and reduced motion. Make the skeleton pulse and these optional transitions static when reduced motion is requested.

## Task 8 — Verify and package

- [x] Run `bun run typecheck`, `bun run test`, `bun run test:webview`, `bun run test:extension`, `bun run package`, and `git diff --check`.
- [x] Repeat the live GitHub check and the shared inspector flow in the packaged VS Code webview. Open a file in the editor, return, switch the active installed copy, and check the correct lockfile when updating or removing a fixture.
- [x] Capture representative wide and narrow screens, review the Penpot export, and confirm every row of the request checklist against the observed results. Record any remaining failed or unverified case with its reproduction steps.

## Verification record

- The initial work was committed as `b48bca9` before revising the design. The editable Penpot export passed archive validation and the prototype board destinations were checked.
- The GitHub reproduction and historical comparison used the same desktop VS Code version. The final package displayed a live count in Discover, the full skill page, and Installed. [GitHub star availability](../../research/github-star-availability.md)
- Chromium exercised both cross-scope install forms, the dual-scope inspector, per-file actions, alternate Back routes, and saved collection entry return. Loading checks covered delayed, empty, failed, and retried responses. Reduced-motion checks covered skeletons and the keyboard-controlled theme menu.
- The disposable VS Code host tested the pinned Skills CLI lifecycle, including a workspace update and a global removal. A separate packaged webview run switched copies, opened the local editor, returned to the removal result, and verified that the global lock entry was removed while the workspace copy and its lock entry remained.
- Type checking, 59 Bun tests, browser and extension host suites, VSIX packaging, and `git diff --check` passed.
