# Skills Manager v1 build and verification

Use Bun to install project dependencies. Skill management runs the packaged Skills CLI 1.9.1 with Git and Node.js 22.20.0 or newer. The extension targets local desktop VS Code starting at 1.105.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run test:webview
bun run test:extension
bun run package
```

The package command writes `dist/vscode-skills-sh-<version>.vsix` using the version in `package.json`. Use **Extensions: Install from VSIX** in desktop VS Code and select the generated file. Open the full-page manager with **Skills: Open Manager** or the editor toolbar action.

## Debug from the repository

Open the repository in desktop VS Code and press **F5** with **Debug Skills Manager** selected. VS Code runs `bun install --frozen-lockfile`, then builds the extension and webview with source maps. In the temporary Extension Development Host window, run **Skills: Open Manager**. VS Code must be able to find Bun on its PATH.

When you start debugging from a WSL window, Skills Manager runs in the WSL workspace host. Bun, Node.js, Git, and global skill storage are resolved in that environment.

## Automated checks

The webview tests need Playwright Chromium. The desktop integration tests use disposable VS Code user and extension directories. On headless Linux, start them under an X11 virtual display. Set `SKILLS_VSCODE_TEST_VERSION` to test another desktop release.

## Publish to the VS Code Marketplace

GitHub Actions builds and tests a VSIX on branch pushes and pull requests. The **VS Code Marketplace** workflow also accepts a manual run for a release. A manual run with **Publish** left off builds the same downloadable artifact. [Workflow](../../.github/workflows/marketplace.yml)

1. Open the `RayIci` publisher in Visual Studio Marketplace. **Skills Manager by RayIci** uses the extension ID `RayIci.vscode-skills-sh`. [Publisher management](https://marketplace.visualstudio.com/manage/publishers/)
2. In the Marketplace publisher’s **Trusted Publishing** settings, create a policy using the values below. The `marketplace` GitHub environment is configured to accept deployments from `main` only. GitHub Actions exchanges its OIDC token for a short-lived Marketplace credential. [GitHub environment settings](https://github.com/RayIci/vscode-skills-sh/settings/environments) · [Microsoft setup guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)

| Marketplace policy field | Value |
| --- | --- |
| Policy name | Skills Manager releases |
| Repository owner | `RayIci` |
| Repository | `vscode-skills-sh` |
| Workflow | `marketplace.yml` |
| Environment | `marketplace` |

Once the release commit is on `main`, run **VS Code Marketplace** from GitHub Actions, select `main`, turn on **Publish**, and enter the exact version from `package.json`. The workflow tests and uploads that same VSIX, then waits for the Marketplace to validate the public version. Confirm its status in the publisher portal before retrying if the validation window expires. Bump the manifest version before publishing a later release. [GitHub Actions workflow](https://github.com/RayIci/vscode-skills-sh/actions/workflows/marketplace.yml)

## Release exercises

- Open from both VS Code entry points. Use keyboard navigation through the four tabs and switch the current editor theme, including a high-contrast mode. Check the explicit light and dark overrides and a narrow editor group.
- Search Skills.sh and inspect the summary, install counts, stars, audit, and files. Paste a compatible repository and verify listing and installing still work if catalog lookup fails.
- Install a fixture skill into a chosen workspace for named agents. Confirm the same entry appears in Skills CLI inventory and `skills-lock.json`.
- From Installed, inspect a file, open it in VS Code, and return to Skills Manager. Verify the same preview is still open.
- Open the manager on Discover with an available workspace update. Check that the scope count appears automatically and that **Review update** is available in the Installed table's **Update** column. Verify **Refresh updates** preserves the current scope and filters.
- Install the same skill globally and in the workspace in both orders. Update one from a new fixture commit and remove a reviewed copy. Confirm the other copy and its lock entry remain.
- Save favorites and a live repository. Reopen the editor and preview a collection that contains both. Check duplicate entries, two sources for the same name, and retry of a failed item in its original destination.
- Check that Recommendations renders the seed catalog offline, preserves the last valid catalog after a bad response, and passes only the selected skills from a repository into the normal install review.
- On two local VS Code installations with the same extension version and Settings Sync account, enable Extensions sync in the same profile. Create Work and Personal collections on the first, wait for sync, then reopen Saved on the second. Verify both collections and their entries. Edit one collection on the second machine, let it sync, then return to Saved on the first machine and verify the edit.
- Inspect the VSIX for the packaged CLI and its production dependencies. Install into a temporary desktop profile. Smoke-test Git credentials with an authorized private repository if one is available.
