# Recommendations catalog

## What users can do

Recommendations opens on a curated list of skill repositories. Each row shows the repository name, a short description, and **Install**. Start with `emilkowalski/skills`, `obra/superpowers`, `mattpocock/skills`, `anthropics/skills`, `addyosmani/agent-skills`, `vercel-labs/agent-skills`, and `openai/skills`. The bundled Skills CLI listed each repository successfully. GitHub popularity informs curation. The list order comes from the catalog. [Repository research](../../research/recommendations-catalog-and-saved-sync.md)

**Install** opens a dialog and lists the repository's skills on demand. Every skill starts selected. Users can change individual selections or use **Select all** and **Clear selection**. The list scrolls within the dialog, with the selected count and **Continue** in view. Loading, failed listing with retry, and empty repositories each have a visible state.

```text
Recommendations
  Skill repositories
  Superpowers       Planning, debugging, and verification       [Install]

Install from obra/superpowers
  [Select all] [Clear selection]
  [✓] brainstorming
  [✓] systematic-debugging
  [✓] verification-before-completion

  3 selected                                     [Cancel] [Continue]
```

**Continue** takes the selected skills into the existing install review for destination, agents, workspace trust, replacement review, and results. The normal review accepts up to 50 skills and one skill per normalized install name. All seven initial repositories fit the limit and had unique install names in the bundled CLI listing. If a repository grows beyond 50 skills or contains conflicting names, initially show every skill selected and explain which selections need to change before enabling **Continue**. Keep the selection for this dialog only. Opening or installing a recommendation leaves bookmarks and collections as they were.

Render the picker and normal review as successive steps in the existing dialog shell. Back from the review returns to the picker with selection preserved. Escape or Cancel closes the flow and restores focus to the repository's **Install** button. Keep the existing Recommendations navigation and bundled skill and tool rendering available. The remote catalog in the first reader supports repository sections only. Remote individual skills, remote tool links, and Saved sync are later work.

## Publishing and compatibility

Use the versioned JSON file chosen for this project, `catalog/v1.json` on this repository's public default branch. The extension host reads it from a fixed HTTPS raw-file URL. A catalog-only merge can then add, remove, reorder, or edit content without a Marketplace release. Ship the first client that reads it with the same validated seed catalog as an offline fallback. Releases already installed before that client continue using their bundled data.

The v1 document has `schemaVersion: 1` and an ordered `sections` array. Each section has a stable `id`, a `kind`, a `title`, and an ordered `entries` array. Each entry has a stable `id`, a `kind`, and the display fields needed by its renderer. A repository entry identifies a public GitHub repository by `owner/repo`. The picker resolves it explicitly on `github.com`, including for users whose GitHub CLI defaults to an enterprise host. The catalog supplies plain text and repository identifiers. The extension owns the layout and install actions.

Readers accept optional fields and skip unrecognized section and entry kinds inside v1. A v1 reader can display its repository section alongside a newly added section it skips. Preserve usable v1 sections while v1 readers are supported. An explicitly empty supported section clears its entries. A feed with only unrecognized sections leaves the last usable feed in place. Keep IDs stable across edits and reject duplicate IDs and invalid recognized entries. If required fields or their meaning must change incompatibly, publish `catalog/v2.json` and continue to maintain v1 for its clients. A new component or action needs extension support before it can appear.

Show the most recent validated catalog or the bundled seed while checking for updates. Revalidate on entering Recommendations when the cache is stale. Use conditional requests when the server provides an ETag. Keep the last valid catalog during an outage, timeout, invalid response, or unsupported version. Fetch in the host without credentials and enforce a timeout, response size limit, and bounds on the data. Use the existing repository parser and listing action when the user explicitly opens the picker. A catalog refresh should preserve focus and an in-progress selection by keeping the open picker's snapshot independent of the list behind it.

## Approaches

- **A JSON file in this repository.** Chosen for the first catalog. It uses existing reviews and Git history to publish and roll back content, with no hosting setup.
- **GitHub Pages.** Provides a separate static deployment and an option for a project-owned domain. Consider it if the catalog needs an independent URL or publication schedule.
- **A live popularity service.** Would rank repositories automatically. A curated list gives maintainers control over which repositories appear and lets them verify compatibility before featuring one.

## Before shipping

Use the existing Base UI and shadcn components and maintain keyboard interaction and scroll containment. Check the modal at standard and narrow editor sizes. The user approved browser review during implementation because the local Penpot service cannot run. Track the editable Penpot update as a follow-up. [Implementation plan](../plans/2026-12-24-recommendations-catalog.md)

Cover first load, cached and offline load, an invalid update, an unsupported future version, and unknown additive sections. In the webview, verify all skills are initially selected, deselect one, and confirm only the remaining exact skills enter the normal review. Cover retry, empty results, over-limit and conflicting selections, Back, and focus on close. Validate the public feed and recheck the seeded repositories with the pinned CLI before releasing the reader.
