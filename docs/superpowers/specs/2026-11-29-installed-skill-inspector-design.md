# Installed skill inspection and navigation

The editable Penpot file contains eight draft boards for this revision. Start with **Draft · Installed workspace list** or **Draft · Installed global list** to see the update column and the scoped file inspector. **Draft · Discover file tree** shows the matching source inspector and collection navigation.

## Shared skill page

Reuse the Discover skill page layout for the selected installed copy. Show **Installed · Workspace** with the folder name or **Installed · Global** below the skill name. Preserve the file tree, selected-file preview, source, and published audit. The installed page reads the local copy.

Align **Review update**, **Remove skill**, and **Install globally** or **Install in workspace** in the shared action area. Review and confirmation stay scoped to the selected copy. If both copies exist, provide a way to reach the other copy. Keep the scope of the currently opened copy visible.

Each file row has a separate **Open in VS Code** action. Installed files open the validated local file. Source files open a read-only snapshot from the reviewed revision. Display a clear error when a file cannot be opened, including unsupported link types or a file beyond preview limits.

The top-left Back button returns to the screen that opened the current view. Apply this to skill details, update and removal review, install steps, audit, and collection pages. Keep form cancellation near its submit action.

## Updates and GitHub stars

Use a dedicated **Update** column alongside **Status** in each scope's inventory. A skill with an available update shows **Review update** in that column and on its skill page. Scans run when the manager opens, after a workspace or installation changes, and every 15 minutes while it is open. **Refresh updates** repeats the scan in the current view. Applying an update still requires review and confirmation.

Show an outline star next to GitHub star counts and labels. Distinguish a pending lookup from an unavailable count and continue to use the filled star to identify favorites.

## Approach

Sharing the file inspector gives Discover and Installed the same keyboard and file-opening interactions. The data source and actions depend on whether the page shows the installed copy or a Git snapshot. Restyling the separate installed view would preserve the current independent file picker and make the same interactions harder to keep aligned.
