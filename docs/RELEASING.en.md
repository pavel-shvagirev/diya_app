# Releases

Builds contain no Yandex application ID or secret and the release workflow needs none: each user
registers their own application, see [SIGN_IN.en.md](SIGN_IN.en.md).

## Making a release

1. Update `version` in `package.json` (and `package-lock.json`:
   `npm version X.Y.Z --no-git-tag-version`), and in `CHANGELOG.en.md` / `CHANGELOG.md` rename
   `[Unreleased]` to `[X.Y.Z] - date` and leave an empty `[Unreleased]` above it.
2. On the exact `main` commit run `npm run check` and `npm run e2e` with the isolated test profile.
   Wait for CI (including all three systems and E2E) and CodeQL. Review each security alert and
   record the fix or dismissal rationale in GitHub Security. Open alerts block local approval.
3. **Actions → Release → Run workflow** on `main`, `target: all`. Other branches and single targets
   are for testing only. Retry only failed jobs. Inspect all five archives (12 installers): check
   the application contents, notices and private data. Do not upload logs or personal information.
4. Save the original `installers-*.zip` archives outside the repository. From a clean checkout on
   macOS or Linux, run `node scripts/release-gate.mjs RUN_ID ZIP_DIR` with the numeric Release run ID
   and archive directory. This checks all five digests and requires GitHub CLI access to all three
   alert feeds. Only after review, set the Actions repository variable
   `DIYA_RELEASE_REVIEW` to the printed value after `=`. This is a maintainer approval, not a secret.
   The script only reads GitHub. Do not put a personal token in Actions.
5. Within 24 hours sign the checked commit's tag: `git tag -s vX.Y.Z -m vX.Y.Z`, then
   `git push origin vX.Y.Z`. GitHub must verify both the tag and commit signatures.
   Use a signing key registered on GitHub. The tag must match
   `package.json`. The workflow rechecks the head of `main`, CI, CodeQL, npm audit and the approved
   run, archive IDs and digests. It uses those exact archives, **without rebuilding**. Missing,
   expired or changed inputs block the draft. A new review is required after a change.
6. Require a successful draft ID and digest check on GitHub. The new draft must contain only
   12 installers, five SBOMs and `SHA256SUMS.txt`. Verify the attestation
   and source commit, replace generated notes with the changelog section, install a package and
   check sign-in, browsing and sync. Publish manually. A manual workflow run never publishes.

High and critical npm findings always block release. For a low or moderate advisory only, a reviewed
PR may add its numeric `source`, `name`, `range`, `severity` from `npm audit --json`, `evidence`
(impact, mitigation and review reference) and `expires` (YYYY-MM-DD, midnight UTC, within 14 days)
to `scripts/release-exceptions.json`. Remove stale exceptions. The maintainer approves the exact
commit and exceptions together. No exceptions for signature, integrity or test failures.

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

## SBOM

Compare each `*.cdx.json` (CycloneDX 1.6) with extracted installers for that target. On the target
OS, run `node scripts/sbom.mjs RESOURCES OUTPUT` on the directory containing `app.asar` and compare
the new file with the attached one. Run `gh attestation verify` on each SBOM as for an installer.
The inventory covers ASAR modules and hashes of JavaScript, SQLite and fonts. Electron and frontend
libraries are listed as build inputs, not an exhaustive inventory of Chromium components.
Do not publish on mismatch. To recover from a blocked merge, the owner compares saved branch and
tag rules, repairs only the failing check and reruns it without bypassing protection.

## Comparing builds

Run **Repro** manually on a trusted branch. Select one target (default: `linux-x64`) or `all`.
Each target builds the same commit twice on one runner, with separate directories and caches.
The workflow does not publish artifacts or replace the Release checks. It requires network access.

To compare two local release directories from the same platform, run
`node scripts/repro.mjs first/release second/release`. The check compares relative paths and
SHA-256 digests of the resources, including the ASAR, unpacked native files and the SBOM.
It ignores filesystem timestamps, not signed bytes. Missing or changed payloads fail the check.
Installer names must match. Different installer bytes are reported separately: inspect the
containers before distributing them. A pass alone does not establish byte-for-byte reproducibility
of installers, the whole Electron runtime or builds on another machine.
