# VS Code Marketplace Trusted Publishing

Checked on 2026-11-29 against Microsoft’s publishing documentation, the released `vsce` source, and GitHub Actions documentation.

## Publisher and policy

Create or open the Marketplace publisher through the management portal. Its ID must match `publisher` in the packaged extension’s manifest. This repository currently packages `skills-manager-dev.skills-manager`. Select **Trusted Publishing**, expand **Create**, and fill in these fields. [VS Code publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#create-a-publisher) · [Trusted Publishing policy setup](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing) · [Extension manifest](../../package.json)

| Field | Value |
| --- | --- |
| Policy name | A descriptive label, such as `Marketplace release`. |
| Repository owner | Exact GitHub owner login, currently `RayIci` for the configured origin. |
| Repository | Repository name alone, `vscode-skills-sh` for the configured origin. |
| Workflow | Filename under `.github/workflows`, such as `release.yml`. Enter the filename including its extension. |
| Environment | Exact environment named by the publishing job, such as `marketplace`. Leave empty if the job has no environment. |

The policy applies at publisher scope. A first release can create a new extension under that publisher. `vsce` uses the publisher ID to exchange the token and calls the Gallery create operation if the extension is absent. The Dart Code maintainer reported that the first version of a new test extension appeared in Marketplace after a Trusted Publishing run. The first release for this repository remains to be exercised. [Token exchange source](https://github.com/microsoft/vscode-vsce/blob/v4.1.0/src/oidc.ts#L74-L113) · [Gallery publish source](https://github.com/microsoft/vscode-vsce/blob/v4.1.0/src/publish.ts#L197-L260) · [Dart Code first-release report](https://github.com/microsoft/vsmarketplace/issues/2316)

## Branches and tags

The Marketplace form has five fields. To restrict publishing to release tags, configure the matching GitHub environment with **Selected branches and tags**, add a **Tag** rule matching the release tag pattern, and have the OIDC job reference that environment. GitHub matches deployment rules against the run’s `GITHUB_REF`. A release event supplies the release tag, and a `push.tags` filter can limit which tag pushes start a workflow. Private repositories need GitHub Pro, Team, or Enterprise to use environment deployment branch and tag rules. [Marketplace policy fields](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing) · [GitHub environment setup](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) · [Deployment ref rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags) · [GitHub release event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release) · [GitHub push filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore)

## Publishing a prebuilt VSIX

Run the repository’s pinned `@vscode/vsce` 4.1.1 on Node.js 22 or later. The VS Code 1.144 notes cite 4.0.2 or later, and the 4.1.0 release includes the current Marketplace token exchange contract and visible OIDC help. Give the publishing job `id-token: write`, configure the matching environment, and make the already-built VSIX available to that job. The CLI requests and exchanges the GitHub token itself. Each GitHub token can be exchanged once, and the Marketplace credential lasts up to 15 minutes. [VS Code 1.144 release notes](https://code.visualstudio.com/updates/v1_144#_publish-extensions-with-oidc-and-trusted-publishing) · [vsce 4.1.0 release](https://github.com/microsoft/vscode-vsce/releases/tag/v4.1.0) · [vsce 4.1.1 manifest](https://github.com/microsoft/vscode-vsce/blob/v4.1.1/package.json) · [VS Code workflow example](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing)

```sh
bun run vsce publish --oidc --packagePath path/to/extension.vsix
```

`--packagePath` reads the publisher, version, and target from the VSIX. The option conflicts with a positional version and `--target`. OIDC is mutually exclusive with explicit `--pat` and `--azure-credential` flags. [vsce publish options](https://github.com/microsoft/vscode-vsce/blob/v4.1.1/src/main.ts#L194-L220) · [Prebuilt VSIX handling](https://github.com/microsoft/vscode-vsce/blob/v4.1.1/src/publish.ts#L101-L155)

Trusted Publishing is available for GitHub Actions. On private repositories, run the configured job within 48 hours of creating the policy. The first successful token exchange makes the policy permanently active. You can reopen an expired policy for another 48 hours. After the upload, check that the expected version appears in the publisher hub or in `vsce show <publisher>.<name>` after Marketplace validation. Microsoft has an open issue where `vsce publish --oidc` reported success for a Gallery request that the server rejected. [Microsoft rollout and policy lifecycle](https://developer.microsoft.com/blog/trusted-publishing-visual-studio-marketplace/#github-policy-lifecycle) · [vsce false-success report](https://github.com/microsoft/vscode-vsce/issues/1354)
