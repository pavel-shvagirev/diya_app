# Changelog

[Русский](CHANGELOG.md) · Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versions: [SemVer](https://semver.org/).

## [Unreleased]

### Fixed

- The macOS release icon no longer shows extra transparent margins. Full-bleed artwork lets
  macOS apply its own rounded mask at the standard Dock size.

## [0.3.0] - 2026-12-25

### Added

- A software bill of materials (SBOM) for each platform and architecture. The app now includes
  third-party license texts.

### Changed

- Active sync requests a scan after a Trash restore instead of waiting for the next poll.
  Folder listings and file downloads now run in parallel within each stage.
- Expand Trash folders in the sidebar to browse their contents.
- Right-click Trash to empty it with confirmation, or a folder inside it for the same actions
  as in the file list.
- Sync moves a folder deleted locally to the Disk trash as one item so it can be restored
  with its contents. Files previously deleted separately are not regrouped.

### Fixed

- Sync stops if the local root is missing. It no longer recreates an empty folder and interprets
  it as a bulk deletion on the next run.
- Sync rechecks Disk contents before deletion. If the response is lost, a surviving or restored
  copy is downloaded instead of deleted again.

### Security

- Release drafts use only reviewed builds from `main`. Maintainers can verify the provenance and
  checksums of installers and SBOMs before publication.

## [0.2.8] - 2026-11-06

### Changed

- Less traffic to the Disk when nothing changed there: a sync run first reads the Disk's revision
  (one request) and, if it is the one seen before the last file list, does not read the list
  again. A change by another client always moves the revision and is picked up at the next run;
  our own writes, a walk, a change made in the file manager, a missing checksum, or a revision
  that is missing or unreadable make the next run read the list as before (a warning is logged
  once if the field is missing or changes format). The full walk every 30 minutes and "Sync now"
  are unchanged, and an empty folder made on the Disk is still found by the walk only.

## [0.2.5] - 2026-11-05

### Added

- Start in the tray: when sync is set up and a session is saved, the app opens without a window
  and shows a system notification (a click opens the window); otherwise the window opens as
  before. On macOS the Dock icon is shown only while a window is open.
- A second launch of another version (an installed `.deb` running, an AppImage started) says that
  the running copy stays and how to switch; the same version just brings the window forward.
- Menu "About Diya": version, repository link, the "not affiliated" notice.
- Releases carry `SHA256SUMS.txt` and a signed build attestation (`gh attestation verify`).
- Linting of Markdown (`markdownlint-cli2`) and YAML (`scripts/lint-yaml.mjs`) in `npm run check`,
  the pre-commit hook and CI; prose lines are limited to 100 columns.

### Changed

- Linux AppImage uses the static runtime (electron-builder toolset 1.0.3): it no longer needs
  `libfuse2` and no longer fails on arm64 with `libz.so: cannot open shared object file`.
- Linux icons are shipped in the standard sizes (16 … 512 px); `.deb`/`.rpm` showed a gear because a
  lone 1024 px icon is not found by the icon theme. The window is tied to its launcher
  (`desktopName`), so the dock shows the icon of the running app.
- The log tells network failures apart (`fetch failed (ECONNRESET)` instead of `fetch failed`),
  names a timed-out request once, and says once per run that another run is queued.
- Build and test toolchain moved to Vite 8, Vitest 5, plugin-react 6 and esbuild 0.28; all
  Dependabot alerts on the old test toolchain are closed. Tests for the UI handlers that Vitest 5's
  stricter coverage measurement showed as untested; the thresholds are 99/99/97/95.

### Security

- Only the app's own two pages count as trusted frames and allowed navigation (any other local
  `file:` address did before).
- The log redacts links and credentials in message texts; its folder and file are readable by the
  user only.

## [0.2.1] - 2026-11-04

First public release.

### Added

- File manager: folder tree, table, toolbar, context menu, trash (folders inside it, "Restore
  as…"), status bar with quota and live progress. Light/dark theme, Russian and English.
- Sign-in with your own Yandex application (device flow, or a pasted token); the secret and the
  session are stored encrypted. Guide: `docs/SIGN_IN.en.md`.
- Two-way folder sync with conflict copies, deletion safeguards and a persistent state. Folders
  follow deletions like files do (an empty one is checked by its own request, so it goes within
  a minute); the Disk is read as one flat list of files, and a file is
  deleted locally only after the Disk confirms it is gone.
- Free space is checked before an upload of 64 MB or more.
- Log window (`Ctrl/Cmd+Shift+L`) with a red warning while `trace` is recorded; `diya.log` is
  moved to `diya.log.1` at 5 MB. Tokens and signed links are redacted.
- Tray; closing the window keeps sync running.
- Installers: macOS (dmg, zip), Windows x64/arm64 (installer, portable), Linux x64/arm64
  (AppImage, deb, rpm). CI with lint, typecheck, tests, CodeQL, dependency audit.

### Changed

- Sync runs are at least 5 s apart ("Sync now" starts at once); a file the Disk responds with
  5xx/429 is retried after 1, 2, 4 … 30 min instead of on every run.
- Pausing or quitting cancels the run in flight, including requests and transfers.
- Creating public links is disabled (existing links can be revoked).
- Electron 45, better-sqlite3 13, electron-builder 26; requests go through undici 8.

### Security

- IPC refuses foreign frames and validates all input; web permission requests are denied.
- The sync folder cannot be the whole disk, the home or a system folder; symbolic links are not
  followed; "Show in folder" accepts only the sync and app data folders.
- Packaged builds: Electron fuses, asar integrity; Linux: no tokens in a plain-text keyring.

### Fixed

- A download could crash the app (`assert(!this.paused)`, nodejs/undici#5360).
- Small files were uploaded empty, which produced chains of conflict copies.
- A hung connection no longer freezes sync.
