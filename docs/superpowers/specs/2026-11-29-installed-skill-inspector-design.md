# Installed skill inspection and navigation

The editable Penpot file contains the boards for this revision. Start with **Installed · Workspace inventory** or **Installed · Global inventory with updates**. The two **Installed skill** boards with both scopes show how switching the active copy changes the files and actions. **Discover · File inspector** shows the source inspector and collection navigation. The narrow inspector, nine loading boards, and **Motion and loading handoff** cover smaller editors and feedback states. [Editable design](../../../design/penpot/skills-manager.penpot)

## Shared skill page

Reuse the Discover skill page layout for the selected installed copy. Show **Installed · Workspace** with the folder name or **Installed · Global** below the skill name. Preserve the file tree, selected-file preview, source, and published audit. The installed page reads the local copy.

Align **Review update**, **Remove skill**, and **Install globally** or **Install in workspace** in the shared action area. Review and confirmation stay scoped to the selected copy. If both copies exist, provide a way to reach the other copy. Keep the scope of the currently opened copy visible.

Each file row has a separate **Open in VS Code** action. Installed files open the validated local file. Source files open a read-only snapshot from the reviewed revision. Display a clear error when a file cannot be opened, including unsupported link types or a file beyond preview limits.

The top-left Back button returns to the screen that opened the current view. Apply this to skill details, update and removal review, install steps, audit, and collection pages. Keep form cancellation near its submit action.

## Updates and GitHub stars

Use a dedicated **Update** column alongside **Status** in each scope's inventory. A skill with an available update shows **Review update** in that column and on its skill page. Scans run when the manager opens, after a workspace or installation changes, and every 15 minutes while it is open. **Refresh updates** repeats the scan in the current view. Applying an update still requires review and confirmation.

Show an outline star next to GitHub star counts and labels. Distinguish a pending lookup from an unavailable count and continue to use the filled star to identify favorites.

## Loading and motion

Use shadcn/ui skeletons that match the rows, summary, inventory header, file tree, preview, form fields, or metrics they replace. While Discover is waiting for search results, reserve space for the results and the wide-layout summary. Pulse each placeholder group together, using a foreground-derived fill that stays visible against the active VS Code theme.

Animate the active tab underline and inspector, audit, and install entrances for 160 ms after pointer navigation. Keyboard navigation updates immediately. Keep anchored menus at 160 ms, completed operations at 140 ms, and selection colors at 120 ms. Reduced motion keeps skeletons static and navigation immediate.
