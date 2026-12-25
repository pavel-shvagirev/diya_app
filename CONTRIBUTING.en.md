# Contributing

[English](CONTRIBUTING.en.md) · [Русский](CONTRIBUTING.md)

## Setup

```sh
node scripts/check-dependencies.mjs
node --test scripts/check-dependencies.test.mjs
npm ci --ignore-scripts --no-audit --no-fund
node scripts/audit-signatures.mjs
node scripts/build-inputs.mjs
npm run prepare
npm run native:rebuild:node
npm run check        # lint (code, Markdown, YAML) + typecheck + format + tests with coverage
npm start            # build + run with YADISK_USER_DATA set to a temporary directory
npm run e2e          # the real app against an in-memory Disk (needs a display)
```

Before each attempt, the script verifies the Sigstore trusted root with npm's bundled TUF client.
This prevents parallel npm checks from updating the same file at once. Cache preparation errors
stop the build. Do not replace the script with a direct call to `npm audit signatures`.

For transient fetch errors or a missing signing key, CI retries the signature audit with a fresh
cache after 20 and 40 seconds. The build stops if the third attempt fails.
On retries, `scripts/attestations/` supplies the original public npm responses for three
exact versions. The source is `https://registry.npmjs.org/-/npm/v1/attestations/<name>@<version>`.
The script checks the pinned SHA-256 before caching. npm still verifies signatures and attestations.
Never reuse these files for other versions. Remove obsolete files and pins together.
Invalid or missing required signatures stop the build without a retry.

CI runs `node scripts/audit-signatures.mjs` with the pinned npm version. It checks SLSA
provenance for the package names in `scripts/provenance.json`, including upgrades. Review
exceptions per version. A missing statement or unreadable cache blocks the build.
Run `node scripts/build-inputs.mjs` before rebuilding SQLite to check its native files.

Stop if `npm audit signatures` fails. Registry signatures and available provenance attestations
help verify package origin, not whether the code is safe.

Check dependencies before installation. `--ignore-scripts` disables automatic npm scripts.
After reviewing the sources, run `npm run prepare` for local hooks and rebuild SQLite separately.
This does not isolate code executed later by builds and tests.

PRs also run checks from the base branch. Review new install script approvals separately.
Pin direct dependencies exactly. CI and release builds block high and critical findings across
all dependencies.
After installation run `node --test scripts/tar-compat.test.mjs scripts/minimatch-compat.test.mjs`.
Review tar, plist, semver, node-gyp and minimatch overrides when updating builders. Run `npm ls --all`
to detect stale nested versions and test packaging on every platform. The TypeScript parser declares
an optional `@typescript/native` peer alias. Only the reviewed metadata is allowed, not installation.

CI uses Node.js 22.24.0 and npm 10.9.9.

Before opening a PR, run `node scripts/check-repository.mjs` from the repository root.
It checks paths, document pairs, changelog versions and the release verification example.
The whitespace check compares against HEAD by default. Pass the full base commit SHA to
check the entire branch. Use `git diff --check` locally for whitespace details.

Run `node --test scripts/electron-inputs.test.mjs` after installation. On Electron upgrades,
compare each archive SHA-256 from the release with `electron/checksums.json` before updating
`build.electronDownload.checksums`. Never disable verification.

`npm test` rebuilds `better-sqlite3` for Node; `npm start` and `npm run e2e` rebuild it for
Electron. `npm run check` runs `test:coverage` without `pretest`. After running Electron, run
`npm run native:rebuild:node` before `npm run check`. To rebuild for Electron manually, run
`npm run native:rebuild:electron`.

## Dependency changes

Dependabot waits seven days for routine npm and Actions updates, 14 for npm majors. Review major
Actions changes manually after 14 days. Urgent security fixes need review, not a waiting period.
Do not auto-merge. CI checks the GitHub dependency diff against the base policy. New high or
critical findings and unreviewed npm licenses block the PR. Review a new license separately before
changing the allowlist. Archive the explanation in the PR, not in an exception to CI.

## Rules

- Credit `Diya contributors` in packages. Use Issues for support and [SECURITY.en.md](SECURITY.en.md)
  for vulnerabilities. Keep the GitHub account in repository URLs and CODEOWNERS. Preserve commit
  authorship, signatures and required copyright notices.
- Prose in Markdown and YAML stays within 100 columns (`npm run lint:md`, `npm run lint:yaml`);
  tables and code blocks are exempt.
- Small, focused pull requests; one logical change per commit (`feat:`, `fix:`, `docs:`, …).
- Behaviour changes come with a test; a bug fix starts with a failing test that reproduces it.
- Do not mock a response shape you invented: take it from the official Yandex Disk docs
  (<https://yandex.ru/dev/yandex-360/disk/rest/en/>) and cite the page in the test.
- UI: follow [docs/DESIGN.md](docs/DESIGN.md) (tokens only, no hard-coded colours, a hint on
  every action button). Add user-visible strings in both languages (`strings.ts` for the renderer,
  `menu-strings.ts` for the main process).
- Anything with a security impact needs a note in the PR; a function with a known problem is
  switched off through `src/shared/features.ts`, enforced in the main process.
- Update `CHANGELOG.en.md` and `CHANGELOG.md` for user-visible changes; keep every Russian/English
  document pair in step (`X.md` is Russian, `X.en.md` English: README, CHANGELOG, CONTRIBUTING,
  SECURITY, CODE_OF_CONDUCT, ARCHITECTURE, RELEASING, SIGN_IN).
- Never commit tokens, client secrets, personal paths or account data; fixtures use fake values.
- Be respectful: [CODE_OF_CONDUCT.en.md](CODE_OF_CONDUCT.en.md).
- Working with an AI assistant: [AGENTS.md](AGENTS.md) is the briefing it follows.
- Forks: register your own Yandex OAuth application ([docs/SIGN_IN.en.md](docs/SIGN_IN.en.md)), keep
  the "not affiliated with Yandex" notices, and give the build its own name and icon; the Yandex
  Disk name and logo are not reusable (`assets/brand/NOTICE.md`).
