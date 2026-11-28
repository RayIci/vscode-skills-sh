# Skills Manager

A VS Code editor tab for discovering, inspecting, and managing agent skills through the Skills CLI. Open it with **Skills: Open Manager** or the editor toolbar button.

The extension bundles Skills CLI 1.9.1. Skill operations require Git and a local Node.js 22.20.0 or newer. VS Code looks for Node on its PATH. Set `skillsManager.nodePath` to the executable's absolute path if needed.

Workspace and global skills retain their separate Skills CLI lockfiles. The editor theme is used by default and can be overridden from the Skills Manager header.

The repository’s build and test commands are documented in `docs/testing/v1-release-checks.md`.
