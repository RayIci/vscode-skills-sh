# Skills Manager

Discover, inspect, and manage agent skills in a VS Code editor tab. Search [Skills.sh](https://skills.sh/) or add a compatible Git repository, read the skill files, and choose where to install them.

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=RayIci.vscode-skills-sh) · [Release notes](CHANGELOG.md) · [Report an issue](https://github.com/RayIci/vscode-skills-sh/issues)

![Skills Manager in VS Code showing the Discover results and a preview of the selected skill](docs/images/discover.png)

## Quick start

1. Open a folder in desktop VS Code and run **Skills: Open Manager** from the Command Palette. You can also open the manager from the editor toolbar.
2. Search for a skill in **Discover**, or choose **Add repository** and enter a Git URL or `owner/repository`.
3. Select **Open** to read `SKILL.md`, browse supporting files, and see any published audit reports.
4. Select **Install skill**, choose **Workspace** or **Global**, and confirm the agents that should receive the skill.

## Review and manage skills

- **Inspect before installing.** See the skill summary, Skills.sh install counts, and GitHub repository stars where available. Browse the source tree beside the file preview or open a file in the VS Code editor.
- **Manage both scopes.** Use **Installed** to review local files, check for updates, and remove a selected installation. A skill can have both a workspace and a global copy. The extension uses the standard Skills CLI lockfiles in each scope.
- **Save skills for later.** Favorite an individual skill, bookmark a repository, or organize entries into named collections. Review the skills, destination, and agents before installing a collection together.
- **Install from Recommendations.** Open a curated repository, leave all skills selected or deselect the ones you want to skip, then choose the installation destination and agents. The catalog can update between extension releases.

### Sync Saved across computers

On each computer, sign in to the same VS Code Settings Sync account and enable **Extensions** in **Settings Sync: Configure**. Use the same VS Code profile and extension version on both computers. Favorites, repository bookmarks, and named collections sync through VS Code. Return to Saved after sync completes to see the latest collections. Install skills separately on each computer.

VS Code syncs Saved as one value. Let sync finish before editing Saved on your other computer so those edits start from the latest state. [VS Code Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync)

![Skill inspector with the file tree, SKILL.md preview, security audit panel, and install action](docs/images/inspect.png)

## Requirements

- Desktop VS Code **1.105 or newer**.
- **Git** and **Node.js 22.20.0 or newer** available to the VS Code extension host. The extension bundles the Skills CLI.
- A trusted workspace for changes to workspace skills.

VS Code looks for Node.js on its `PATH`. If it uses a different environment from your terminal, set `skillsManager.nodePath` to the executable's absolute path. In a remote workspace, install Git and Node.js on the host that runs the extension.

## Development

See the [build, debug, and release instructions](docs/testing/v1-release-checks.md) for running the extension from this repository.
