# Batch install and installed previews implementation plan

Use the Superpowers executing-plans, test-driven-development, and verification-before-completion skills.

The webview collects exact skill references and sends them to the existing host review. Discover reads installed inventory and reuses the local file inspector. Base UI handles dialog focus, dismissal, and background interaction. [Design](../specs/2026-12-01-discover-batch-install-design.md)

- [x] Revise the Discover, install review, result, and installed preview boards in local Penpot. Export the native file to `design/penpot/skills-manager.penpot` and inspect the editable boards.
- [x] Extend the browser fixture to install multiple skills and return updated inventory. Cover selecting across searches, partial results, and two sources with the same skill name.
- [x] Give Discover independent result checkboxes and send the selected references through the existing review endpoint. Share the dialog with single-skill entry points. Keep Saved's collection steps inside the same dialog shell.
- [x] Match installed inventory by source, skill name, and explicit selectors. Show installed badges and local files. Refresh inventory after mutations and retain search position on dismissal. Cover workspace and global copies, cross-scope install, and keyboard focus.
- [x] Run Bun type checking, unit tests, the browser suite, and the VS Code extension integration suite. Inspect the dialog and result rows at standard and narrow editor widths.
