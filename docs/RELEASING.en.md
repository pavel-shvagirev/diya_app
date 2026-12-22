# Releases

Builds contain no Yandex application ID or secret and the release workflow needs none: each user
registers their own application, see [SIGN_IN.en.md](SIGN_IN.en.md).

## Making a release

1. Update `version` in `package.json` (and `package-lock.json`:
   `npm version X.Y.Z --no-git-tag-version`), and in `CHANGELOG.en.md` / `CHANGELOG.md` rename
   `[Unreleased]` to `[X.Y.Z] - date` and leave an empty `[Unreleased]` above it.
2. `npm run check` must pass, and CI on `main` must be green on all three systems.
   Before tagging, run `npm audit --include=dev --audit-level=high`. Stop on errors or any high
   or critical finding. Neither CI nor release builds allow exceptions.
3. Dry run: **Actions → Release → Run workflow**. Choose a branch, not a tag. Set `target` to
   `all` or one target, such as `macos-arm64`. A shared dependency audit runs on Linux first.
   If it fails, no builds start. If GitHub cannot allocate a runner, use **Re-run failed jobs**
   instead of restarting the whole run. Download installers from the artifacts. Manual runs
   never publish a release.
4. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z` (the tag must equal the version in
   `package.json`, the workflow checks it, and it builds nothing until CI is green for that commit).
5. The **Release** workflow builds on Linux x64 and arm64 (AppImage, deb, rpm; built on Ubuntu
   26.04, so they target Ubuntu 26.04+ and other distributions with a glibc that new), macOS (dmg
   and zip, Apple Silicon only) and Windows x64 and arm64 (installer and portable), each on a runner
   of its own architecture, and attaches everything to a **draft** release. Review the artifacts,
   then publish the draft.
6. The workflow also attaches `SHA256SUMS.txt` and a build attestation (needs the `id-token` and
   `attestations` permissions of the publish job). Before publishing: replace the generated notes
   with the `[X.Y.Z]` section of the changelog, install at least one bundle and check sign-in,
   browsing and sync.

The build runs `node scripts/notices.mjs` to collect licenses in `dist/notices`.
The Release workflow checks the unpacked application before uploading artifacts.
After installation check `resources/notices` (`Contents/Resources/notices` on macOS).
When dependencies change, compare `scripts/notices.mjs` with the packaged components.

Release uses a fresh tool cache. `node scripts/build-inputs.mjs --seed` verifies the archives
in `scripts/build-inputs.json` before packaging. Review upstream releases and SHA-256 digests
before changing these pins. The Ubuntu runners must provide `rpm` version `6.0.1-1build1`.
The workflow does not install or upgrade system packages.

Local build for your OS: `npm run dist` (files appear in `release/`). The rpm target needs the
`rpm` package on Linux; dmg builds only on macOS; Windows installers build on Windows.

## Signing

- macOS: ad-hoc signature (`mac.identity: "-"`, no certificate); not notarized.
- Windows: unsigned.
- CI sets `CSC_IDENTITY_AUTO_DISCOVERY: 'false'`, so no certificate is picked up.

Releases do not use publisher certificates. Before publishing, verify every file as described
[in the README](../README.en.md#verify-the-download). Also check the source commit SHA with
`--source-digest` in `gh attestation verify`. On failure, leave the release in draft.
