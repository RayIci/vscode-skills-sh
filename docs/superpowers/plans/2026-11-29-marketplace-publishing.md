# Marketplace publishing implementation plan

1. Add a GitHub Actions workflow that installs frozen Bun dependencies, runs type checking and the Bun and Chromium suites, and packages the VSIX. Run desktop integration tests against that exact package before uploading the artifact.
2. Add a separate publishing job for an explicit manual run on `main`. Require the requested version to match the manifest and the permanent publisher to replace the development ID. Use Marketplace Trusted Publishing and verify the exact published version in the gallery.
3. Document the owner-side Trusted Publishing and GitHub environment settings. Validate the workflow and its release guard locally, then run the existing test and packaging commands.
