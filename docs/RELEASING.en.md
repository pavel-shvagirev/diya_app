# Releases

Builds contain no Yandex application ID or secret and the release workflow needs none: each user
registers their own application, see [SIGN_IN.en.md](SIGN_IN.en.md).

## Local build

No GitHub Actions access, signing keys or Yandex account are needed to build. Install Git and use
an internet connection, Node.js 22.24.0 (see `.nvmrc`) and npm 10.9.9 to match CI. Use native Node.js
for your architecture. Building native modules from source requires Python 3 and C++ tools: Xcode
Command Line Tools on macOS, Visual Studio Build Tools with C++ on Windows, or `make` and `g++` on
Linux. RPM packaging needs `rpm`. Run each command separately and stop on error.

For a new checkout start with the first two commands. In an existing checkout start with the version
checks at the repository root. Expect `darwin-arm64` on Apple Silicon.

```sh
git clone https://github.com/pavel-shvagirev/diya_app.git
cd diya_app
node --version
npm --version
node -p "process.platform + '-' + process.arch"
```

### Prepare and test

`npm ci` replaces `node_modules`. Do not skip signature and provenance checks. E2E requires a
GUI session. It creates a temporary profile and uses an in-memory Disk.

```sh
node scripts/check-dependencies.mjs
node --test scripts/check-dependencies.test.mjs
npm ci --ignore-scripts --no-audit --no-fund
node scripts/audit-signatures.mjs
node scripts/build-inputs.mjs
node --test scripts/electron-inputs.test.mjs
npm run prepare
npm run native:rebuild:node
npm run check
npm run e2e
```

### Run without installing

Optional. Choose the macOS/Linux or PowerShell example. Use a test account and a separate local
sync directory. A temporary profile does not isolate your cloud files. Quit through the menu after
testing; closing the window alone may leave the app running.

```sh
profile=$(mktemp -d) && YADISK_USER_DATA="$profile" npm start
```

```powershell
$env:YADISK_USER_DATA = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))).FullName
npm start
Remove-Item Env:YADISK_USER_DATA
```

### Build an installer

On Apple Silicon, from the repository root:

```sh
npm run build
npm run native:rebuild:electron
npm run dist:mac -- --arm64
node scripts/notices.mjs release/mac-arm64/Diya.app/Contents/Resources
```

`build` compiles the app into `dist/`. `dist:mac` packages it in `release/`.
Look for `diya-<version>-mac-arm64.dmg` and a ZIP beside it. On other platforms replace the packaging
command using the table. On Windows or Linux pass the `resources` directory containing `app.asar`
under `release/*-unpacked/` to `scripts/notices.mjs` to check licenses. Keep older outputs separate.
For an unpacked app without installers, use `npm run package` instead of the packaging command.
Local packaging neither publishes files nor generates an SBOM automatically.

| OS      | Node.js | target          | npm                             | Files              |
| ------- | ------- | --------------- | ------------------------------- | ------------------ |
| macOS   | arm64   | `macos-arm64`   | `npm run dist:mac -- --arm64`   | DMG, ZIP           |
| Linux   | x64     | `linux-x64`     | `npm run dist:linux -- --x64`   | AppImage, DEB, RPM |
| Linux   | arm64   | `linux-arm64`   | `npm run dist:linux -- --arm64` | AppImage, DEB, RPM |
| Windows | x64     | `windows-x64`   | `npm run dist:win -- --x64`     | EXE, portable EXE  |
| Windows | arm64   | `windows-arm64` | `npm run dist:win -- --arm64`   | EXE, portable EXE  |

`NODE_MODULE_VERSION` indicates a SQLite build for the wrong runtime. After Electron, run
`npm run native:rebuild:node` before `npm run check`. After Node.js, run
`npm run native:rebuild:electron` before launching Electron. Never bypass signature checks.

## Build with GitHub Actions

For a test build, choose **Actions → Release → Run workflow**, a trusted branch and one target
from the table. The default `all` builds all five targets. It does not publish. You need permission
to run Actions. The commands below use GitHub CLI and Bash **instead of** the web UI. Mac example:

```sh
gh auth status
gh workflow run release.yml --ref main -f target=macos-arm64
gh run list --workflow release.yml --branch main --event workflow_dispatch \
  --limit 5 --json databaseId,createdAt,headBranch,headSha,status,conclusion,url
```

Check the start time, branch and `headSha` against the intended commit. Replace `123456789` with
your run’s `databaseId`. After success download from **Artifacts** on the run page or extract the
files into a fresh directory with the CLI:

```sh
RUN_ID=123456789
gh run watch "$RUN_ID" --exit-status
gh run download "$RUN_ID" -D "$HOME/Downloads/diya-$RUN_ID"
```

Inspect failures with `gh run view "$RUN_ID" --log-failed`. For an infrastructure failure, retry
only the affected job. Find its `databaseId` with `gh run view "$RUN_ID" --json jobs`, then run
`gh run rerun "$RUN_ID" --job JOB_ID` with the actual job ID.

### Save archives for review

For a release, run `gh workflow run release.yml --ref main -f target=all` after step 2 below.
Use that run’s ID. `gh run download` extracts the files. Step 4 needs **original ZIP archives**,
not repacked files. Save them outside the repository with Bash and `unzip`:

```bash
(
  set -euo pipefail
  ZIP_DIR="$HOME/Downloads/diya-review-$RUN_ID"
  mkdir "$ZIP_DIR"
  gh api "repos/{owner}/{repo}/actions/runs/$RUN_ID/artifacts?per_page=100" \
    --jq '.artifacts[] | [.id, .name] | @tsv' |
  while IFS=$'\t' read -r id name; do
    [[ "$id" =~ ^[0-9]+$ && "$name" =~ ^installers-[a-zA-Z0-9.-]+$ ]]
    gh api "repos/{owner}/{repo}/actions/artifacts/$id/zip" > "$ZIP_DIR/$name.zip"
    unzip -tq "$ZIP_DIR/$name.zip"
  done
  files=("$ZIP_DIR"/installers-*.zip)
  test "${#files[@]}" = 5
)
```

Do not overwrite an existing directory. After inspecting the contents, use
`"$HOME/Downloads/diya-review-$RUN_ID"` for `ZIP_DIR` in step 4. Testing ZIP integrity does not
replace digest and content checks.

## Making a release

1. Update `version` in `package.json` (and `package-lock.json`:
   `npm version X.Y.Z --no-git-tag-version`). Rename `[Unreleased]` in `CHANGELOG.en.md` and
   `[Не выпущено]` in `CHANGELOG.md` to `[X.Y.Z] - YYYY-MM-DD`. Restore the original heading
   above the new release in each file, leaving that section empty.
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
5. The tag workflow must verify the review within 24 hours of its creation by the local script.
   Sign the checked commit's tag: `git tag -s vX.Y.Z -m vX.Y.Z`, then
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

## Signing

- macOS: ad-hoc signature (`mac.identity: "-"`, no certificate); not notarized.
- Windows: unsigned.
- Release and Repro set `CSC_IDENTITY_AUTO_DISCOVERY: 'false'` to disable certificate discovery.

Releases do not use publisher certificates. Before publishing, verify every file as described
[in the README](../README.en.md#verify-the-download). Also check the source commit SHA with
`--source-digest` in `gh attestation verify`. On failure, leave the release in draft.

## SBOM

Compare each `*.cdx.json` (CycloneDX 1.6) with extracted installers for that target. On the target
OS, use a checkout of the release commit with dependencies installed. Run
`node scripts/sbom.mjs RESOURCES OUTPUT` from the repository root. `RESOURCES` is the directory
containing `app.asar`; `OUTPUT` must be a new file. Compare it with the attached SBOM.
Run `gh attestation verify` on each SBOM as for an installer.
The inventory covers ASAR modules and hashes of JavaScript, SQLite and fonts. Electron and frontend
libraries are listed as build inputs, not an exhaustive inventory of Chromium components.
Do not publish on mismatch. To recover from a blocked merge, the owner compares saved branch and
tag rules, repairs only the failing check and reruns it without bypassing protection.

## Comparing builds

Run **Repro** manually on a trusted branch. Select one target (default: `linux-x64`) or `all`.
Each target builds the same commit twice on one runner, with separate directories and caches.
The workflow does not publish artifacts or replace the Release checks. It requires network access.

For each local build, keep one unpacked app and its installers in `release/`. Generate one
`*.cdx.json` there as above; `npm run dist` does not generate it. On the same platform, run
`node scripts/repro.mjs first/release second/release`. The check compares relative paths and
SHA-256 digests of the resources, including the ASAR, unpacked native files and the SBOM.
It ignores filesystem timestamps, not signed bytes. Missing or changed payloads fail the check.
Installer names must match. Different installer bytes are reported separately: inspect the
containers before distributing them. A pass alone does not establish byte-for-byte reproducibility
of installers, the whole Electron runtime or builds on another machine.
