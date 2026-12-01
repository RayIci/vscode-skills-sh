# Batch install and installed previews

Selecting a skill for installation should be independent of opening its preview. Discover and repository results offer a checkbox beside each skill and show a count with **Install selected** when the selection has items. Selection persists across searches. **Clear selection** empties the batch. A batch uses one destination and one set of agents. Users can select up to 50 skills and must choose one source per install name.

Single-skill and batch installation use a dialog over the opening view. The dialog holds the destination, agent choices, selected skills, and actions for copying or confirming the install. It also shows replacement confirmation and the result for each skill. Closing keeps the current tab, search, scroll, and preview. Saved collection and repository installs use the same dialog shell and keep their existing source-choice and retry steps.

Discover shows an **Installed** badge when a result matches a local copy by repository and skill name. A repository result with an explicit revision or path also checks the install's tracking entry. A catalog result can open a pinned local copy. Prefer the selected workspace copy, then the global copy, then other open workspace folders. A full installed preview reads local files. When an install finishes, refresh the inventory and the visible preview. Successful selections leave the batch. Failed selections remain available for retry. A result with the same name from a different repository stays independent.

## Approaches

Checkboxes next to the existing result buttons keep previewing and selection independent. A separate selection mode would add a step each time someone changes between browsing and collecting skills.

A batch reuses the host's install review for exact skill references. The Saved collection workflow also supports live repository bookmarks and resolving duplicate sources, which adds steps the Discover batch does not require.

Use the existing editor palette and Base UI shadcn components. Update the local Penpot boards and export the editable file before changing the interface.

The editable Penpot export includes **Discover · Batch install** and **Discover · Single-skill install** flows, plus repository, Saved, and narrow editor boards.

The **Viewport-height Discover** and **Short editor Discover** boards show how search results use the editor height. The results list scrolls within the page, with the selection count and install actions below it. In shallow editor splits, the area above the selection bar can also scroll to keep the search and results reachable. [Editable design](../../../design/penpot/skills-manager.penpot)
