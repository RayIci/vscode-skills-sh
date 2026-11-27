# VS Code Skills Manager v1

## Purpose

Make it possible to discover, inspect, save, and manage agent skills without leaving VS Code. A developer can use the same workspace and global installs from the extension and from the terminal. The Skills CLI remains responsible for installing, updating, removing, and tracking skills.

V1 includes the complete discovery and management flow, favorites, collections, and a separate recommendations tab for skills and tools. Design the interface in local Penpot before developing the extension. Build tool recommendations as the last v1 feature.

## Approaches

| Approach | Tradeoff |
| --- | --- |
| **CLI-first, selected** | Use the Skills CLI for repository enumeration and the installed skill lifecycle. This keeps agent behavior and the standard lockfiles aligned with the terminal. The extension handles previews, combines multiple CLI operations for collections, and reconciles results after each change. |
| Library and CLI | Use the published Skills library to resolve and install the same fetched snapshot, with the CLI handling update checks and updates. The library also writes standard lockfiles by default. This provides structured preview and install results at the cost of maintaining two interfaces. |

The CLI-first approach reflects the product decision to use Skills CLI capabilities wherever they fit. Other acquisition methods and update tracking systems are candidates for v2 or later. [Skills CLI reference](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/docs/commands.md) · [Skills library reference](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/docs/api.md)

## Interface

Open one full-page webview in a VS Code editor tab per window. The **Skills: Open Manager** Command Palette command and editor title toolbar icon both open or focus it. The page uses custom web UI throughout. The extension can use the VS Code editor for opening local files and showing diffs. Use VS Code theme colors, keep keyboard focus visible, and let the two-column layout collapse to a single view in narrow editor groups. [VS Code webviews](https://code.visualstudio.com/api/extension-guides/webview) · [Editor title actions](https://code.visualstudio.com/api/references/contribution-points#contributes.menus)

| Tab | Main view | Primary actions |
| --- | --- | --- |
| Discover | Skills.sh search results and a skill or repository detail view | Add repository, inspect source, save skill or repository, install, copy install command |
| Installed | Inventory with workspace, global, and agent filters | Review files and updates, open local file or source, check for updates, update, remove |
| Saved | Favorites, saved repositories, and named collections | Add or remove entries, rename or delete collections, install one item or the full collection |
| Recommendations | One curated list with category filtering and a skill or tool label | Review a skill and use its usual install flow, or open a tool's official documentation |

Discover is the proposed initial tab. Keep the current tab and destination selection while the panel is open. In a multi-root workspace, show the selected folder by name before a project operation. With no workspace folder, make global skills and saved items available and explain what is required for a project install.

Add a theme menu in the webview header with **Match VS Code**, **Light**, and **Dark**. Default to **Match VS Code**, use VS Code's webview theme tokens, and follow editor theme changes. Save any explicit override in extension storage across sessions. Changing the theme preserves the active tab, filters, and in-progress selections. Use the blue-accented palettes for the two explicit overrides. [VS Code webview theming](https://code.visualstudio.com/api/extension-guides/webview#theming-webview-content)

## Discover and review

- Search the Skills.sh catalog by keyword. Keep catalog search separate from installation so a catalog outage still permits pasting a compatible repository. Use the same Skills.sh search service the CLI uses if CLI output proves unsuitable for the webview. Distinguish an empty result from a failed search. [Skills CLI search implementation](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/src/find.ts)
- Accept repository shorthand or supported Git URLs. Use the CLI to enumerate their skills before installation. Private repositories can use the Git or CLI authentication already configured on the extension host. Show access errors with a way to retry.
- Show the skill name, description, repository, source path when available, and readable `SKILL.md` when it can be retrieved. Allow the user to open the source repository. Label metadata or content that could not be retrieved and keep the inspection read-only.
- Make skill rows clickable and show Skills.sh installs and GitHub repository stars alongside the skill name. In the skill detail, show the summary, both metrics, and the published Skills.sh audit with provider results and links when available. Use an unavailable state for missing data and reserve a numeric zero for a reported zero. [Skills CLI search implementation](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/src/find.ts) · [GitHub repository metadata](https://docs.github.com/en/rest/repos/repos#get-a-repository) · [Skills.sh audits](https://www.skills.sh/audits)
- Browse the skill's file tree and open individual files for read-only inspection. Use the repository source for available skills and the local installed directory for installed skills. Open local files in the VS Code editor on request.
- On an installed skill, show its local file and source. When there is an update and both versions can be read, show a `SKILL.md` diff and the list of added, changed, and removed skill files. Use a read-only source fetch for the preview and the CLI for the actual update. Identify the revision compared when available. A subsequent CLI update follows the locked source's update rules and can see a newer revision. If a review cannot be produced, communicate that before the user chooses whether to update.
- Render skill documents as inert content. Opening a source link or local file is a user-initiated action.

## Install, update, and remove

- Every install has an explicit destination and agent selection. Offer the harnesses supported by the selected CLI version. Show when an agent lacks global support or shares a skill directory with other agents so the user can understand the effective targets. The workspace folder is the working directory for project commands. Global operations use the CLI's global scope on the same host. [Supported agents](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/docs/agents.md)
- Show where the same skill is installed, including the agents in each scope. Offer **Install in workspace** when the skill is globally installed and **Install globally** when it is installed in the workspace. Run a new CLI install in the chosen destination. When both exist, show both and let the user manage either independently. Evaluate conflicts and already-installed agents in the selected destination. [Skills CLI installation scopes](https://github.com/vercel-labs/skills/blob/50894c1d98bc45ca1ab127213e59d6525065b5e7/docs/commands.md#installation-scope)
- The install review shows the source, selected skills, destination, and applicable agents. Copy install command uses the same selections. Use explicit skill names and agent IDs for confirmed installs, including collection installs. If a skill vanishes before installation, show that failure so the user can refresh the preview.
- Build Installed from CLI inventory so terminal installs and existing workspace skills are visible. Show modified, untracked, or missing state when the CLI reports it. Some installed skills lack an upstream source for update checks. Display that state on the relevant skill.
- In the page header, show separate update counts for the selected workspace and global skills. Each positive count opens Installed filtered to its scope and available updates. Hide a scope's count when it has zero known updates or has yet to be checked.
- Apply the selected scope to update and remove commands. Update acts on the installation in that scope and follows CLI agent and lock behavior. Remove exposes agent targets where supported and presents the effective scope before confirmation. If the inventory reports local changes, surface them before a destructive change.
- Prefer machine-readable CLI output where available. Verify supported commands against a released CLI version and keep any output parsing behind the same adapter. Verify resulting inventory and tracking after a mutation. If files are present without a lock entry, show the tracking failure and the next recovery action.
- Serialize changes that share the same lockfile and refresh the inventory after each operation. Batch results distinguish succeeded, skipped, and failed items. Retrying a failed item uses the same destination and targets after the user can review them.

## Favorites and collections

- Favorite a skill from any view that shows it. Save a whole repository as a bookmark. A user can also add individual skills and repository bookmarks to any named collection. Show where entries came from. Persist favorites, bookmarks, and collections in VS Code extension storage across workspaces and sessions.
- Saved repository entries stay live. Resolve their current contents when the user opens an install preview. Saving individual skills gives a collection explicit membership. Saving and previewing operate on bookmarks and source data.
- **Install all** resolves each repository, combines its skills with the individually saved entries, and shows one preview. Select all eligible entries initially. Let users deselect entries and choose a single scope and set of agents for the batch.
- Deduplicate identical skills by source and skill identity. Two repositories that publish the same install name are a collision. Show the source choices and require a selection before installing that name. Flag an existing install with the same name from another source before allowing replacement. When an entry cannot be resolved, show it beside the available items and let the user install the available selection.

## Recommendations

Use a bundled catalog of recommendations curated by the user. Keep the catalog in an editable data file so the extension maintainer can add entries through a release. Support one list, category filters, and both skill and tool entries. Each entry includes a title, short explanation, category, and source or documentation link. Skill entries use the ordinary review, save, and install flow. Tool entries point to official setup instructions. Use OpenSpec and Plannotator as examples for the Penpot prototype. If the catalog content is pending, show an empty state and exercise both entry types with fixtures.

## Penpot deliverable

Create an editable design and clickable prototype in local Penpot before writing extension code. Use realistic sample skills and distinguish sample recommendations from user-supplied content. The prototype should show the editor tab and toolbar placement, all four tabs, and the following flows:

- Search or paste a repository, review a skill, and install into a selected workspace for selected agents.
- Open a skill from a catalog row, read its summary and metrics, inspect its audit, and open a supporting file from its tree.
- Add a workspace installation for a globally installed skill, and add a global installation for a workspace skill. Show the destination, agent selection, and both resulting installs.
- Inspect installed workspace and global skills, review an update, and remove a skill from the intended destination.
- Favorite a skill, save a live repository, and install a collection through the combined preview. Show a name collision and a partial failure with retry.
- Filter recommendations by category, open a skill, and follow a tool's documentation link.

Design loading, empty, unavailable, and error states where the user needs to make a choice or recover. Include the no-workspace and multi-root cases and a narrow editor layout. Use the existing local Penpot instance if available. Otherwise, plan to use Penpot's local self-hosting workflow. [Penpot self-hosting guide](https://help.penpot.app/technical-guide/getting-started/)

## Release checks

- Both VS Code entry points open or focus the same editor tab. Core flows work by keyboard and the page remains usable in light and dark themes.
- Verify that **Match VS Code** follows the editor's light, dark, and high-contrast themes. Verify explicit Light and Dark overrides persist after reopening and that theme changes preserve the active view.
- Discover a Skills.sh skill and install a skill from a compatible repository outside the directory. Verify the workspace lock entry and the matching CLI inventory. Repeat for the global lock on the supported CLI version.
- Starting from a terminal-installed skill, use the extension to inspect it, check for and apply an upstream update, and remove it. Confirm the CLI and extension show the same state afterward. Use a test repository to make upstream change and restoration predictable.
- Install the same source skill in both scopes in each order. Verify that the CLI reports both and that removing one leaves the other available.
- Install a collection with an individual skill also present in a saved repository. Confirm only one copy is attempted, the batch uses the chosen destination and agents, and a failed item can be retried. Confirm new repository skills appear on a later preview.
- Verify favorites and collections survive reopening VS Code. Verify recommendation filters, both entry types, and the empty catalog state. Verify that editing the catalog data and rebuilding is enough to publish an entry.

## Implementation decisions for planning

Keep CLI invocation and installed state in the extension host. The webview sends typed application actions, and the host validates selectors before building CLI arguments. Use argument arrays, keep repository credentials with the host's existing tooling, and keep the Skills CLI as the sole writer of skill lockfiles. The proposed v1 target is local desktop VS Code with a local filesystem workspace. The CLI, credentials, and global lock all belong to that machine. Choose the supported CLI runtime and provisioning method through a compatibility check with the released package. Leave frontend tooling, layout details, and the exact read-only preview transport to the plan and Penpot design.
