# Diya

[English](README.en.md) · [Русский](README.md)

[![CI](https://github.com/pavel-shvagirev/diya_app/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/pavel-shvagirev/diya_app/actions/workflows/ci.yml?query=branch%3Amain)
[![CodeQL](https://github.com/pavel-shvagirev/diya_app/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/pavel-shvagirev/diya_app/actions/workflows/codeql.yml?query=branch%3Amain)
[![Packaging](https://github.com/pavel-shvagirev/diya_app/actions/workflows/release.yml/badge.svg?branch=main&event=workflow_dispatch)](https://github.com/pavel-shvagirev/diya_app/actions/workflows/release.yml?query=branch%3Amain)
[![Release](https://img.shields.io/github/v/release/pavel-shvagirev/diya_app?include_prereleases)](https://github.com/pavel-shvagirev/diya_app/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
[![Supply chain](https://img.shields.io/badge/SBOM-CycloneDX_1.6-blue)](docs/RELEASING.en.md#sbom)
![Yandex Disk](https://img.shields.io/badge/Yandex%20Disk-unofficial%20client-FC3F1D)

Unofficial desktop client for [Yandex Disk](https://disk.yandex.com/): a compact file manager
(folder tree + table), two-way folder sync, trash, and a log window. Windows, macOS and Linux.

> Provided "as is", without warranty ([LICENSE](LICENSE)). Sync moves, overwrites and deletes files
> locally and in the cloud: keep a separate backup of anything you cannot lose.

![Main window](docs/screenshots/en/main-light.png)

<details>
<summary>More screenshots</summary>

![Dark theme](docs/screenshots/en/main-dark.png)
![Settings](docs/screenshots/en/settings.png)
![First start: create your own application](docs/screenshots/en/setup.png)
![Sign-in](docs/screenshots/en/sign-in.png)
![Log window](docs/screenshots/en/log.png)

</details>

## Features

- **File manager:** folder tree, sortable table, breadcrumbs, name filter, drag and drop
  (upload from the OS, move between folders), keyboard control.
- **Operations:** upload and download files and folders, new folder, rename, copy, move,
  delete to the Disk trash, browse the Trash tree, restore folders with their contents
  (also under a new name),
  delete forever, empty trash. Right-click Trash in the sidebar to empty it or right-click
  a folder inside it to open, restore or permanently delete it.
- **Sync:** one pair "local folder ⇄ Disk folder", two-way, every 60 s and on local changes. A file
  changed on both sides keeps both versions (`name (conflict copy YYYY-MM-DD HH-mm).ext`;
  "конфликтная копия" in the Russian interface). Deletions on one side move the file or folder to
  the trash of the other side. A run that would delete a suspicious share of local files is refused.
  If the local sync folder is unavailable, restore the original folder or reconnect the drive.
  Do not replace it with an empty folder. Pause/resume from the tray.
- **Log window** (`Ctrl/Cmd+Shift+L`): API calls, transfers and every sync decision with its
  reason; categories, verbosity, search. Tokens and signed links are never written to it, but file
  names and paths are, so read a log before you share it; the `trace` level also records whole
  Disk responses, so never share a log made at that level.
- **Second launch:** one copy per user runs at a time (installed and portable/AppImage share the
  data folder). Starting another brings the running window forward; if it is a different version,
  a message says that the running one stays and how to switch.
- **Tray:** closing the window keeps sync running (on macOS the Dock icon goes away with the
  window; click the tray icon to bring both back); quit with `Ctrl/Cmd+Q` pressed twice. If sync
  is set up and you are signed in, the app starts in the tray without a window and shows a system
  notification; otherwise it opens the window.
- Light/dark theme follows the system. Interface language: English or Russian; it starts with the
  system language and can be fixed in Settings → Language (applies at once, no restart).
- Public links: existing links are shown and can be revoked; creating new ones is disabled.

## Install

Download the file and `SHA256SUMS.txt` from the same [release](https://github.com/pavel-shvagirev/diya_app/releases).
**Verify the file before installing.** macOS builds have an ad-hoc signature and are not notarized.
Windows builds have no publisher signature. GitHub verifies build origin, not code safety.

### Verify the download

These examples use v0.2.8. Substitute your exact filename and release tag throughout.
In the download directory, run the command for your system:

```sh
# macOS
shasum -a 256 diya-0.2.8-mac-arm64.dmg
# Linux
sha256sum diya-0.2.8-linux-aarch64.rpm
```

```powershell
Get-FileHash .\diya-0.2.8-win-x64.exe -Algorithm SHA256
```

Compare the SHA-256 with the entry for that exact filename in `SHA256SUMS.txt`, ignoring case.
Then verify the build attestation for the same file with [GitHub CLI](https://cli.github.com/)
(Linux arm64 example):

```sh
gh attestation verify diya-0.2.8-linux-aarch64.rpm --repo pavel-shvagirev/diya_app --signer-workflow pavel-shvagirev/diya_app/.github/workflows/release.yml --source-ref refs/tags/v0.2.8
```

If the entry is missing, the hash differs or verification fails, **do not run the file**.
Keep system protections enabled. After verification:

- macOS (Apple Silicon): open the DMG and drag Diya to Applications.
- Windows (x64 or arm64): use the installer or the `-portable.exe` build.
- Linux (Ubuntu 26.04+): open the DEB or RPM in your distribution’s package manager as appropriate.
  For AppImage, mark the verified file as executable in its properties and open it.

## Sign in

Register your own free application at Yandex once and paste its ID and
secret. Press **Sign in with Yandex**: a code appears in the app window (and is copied); paste it
on the Yandex page that opens and allow access. A token obtained for your application also works.
Step by step: [docs/SIGN_IN.en.md](docs/SIGN_IN.en.md).

The session is stored encrypted with the operating-system keystore (Keychain, DPAPI, or the
libsecret/KWallet keyring on Linux). Without a keystore nothing is saved and sign-in repeats on
each start.

## Using it

- **Sync:** Settings (`Ctrl/Cmd+,`) → choose a local folder and a Disk folder → _Apply and start_.
- **Files:** double-click opens a folder or downloads a file; `F2` rename, `Delete` to trash,
  `Enter` open, `Ctrl/Cmd+A` select all. Right-click for the full menu.
- **About:** menu → About Diya (Help → About on Windows and Linux): version and the repository link.
- **Where data lives:** see [Where the app keeps its data](#where-the-app-keeps-its-data).

## Launch at login

The app has no built-in option; add it to the system's startup list. With sync set up it starts
in the tray (a notification says so); closing the window keeps sync running from the tray.

- **macOS:** System Settings → General → Login Items & Extensions → **+** under "Open at Login" →
  choose `Diya` in Applications.
- **Windows:** press `Win+R`, run `shell:startup`, and copy the **Diya** shortcut from the Start
  menu (or a shortcut to the portable `.exe`) into the folder that opens.
- **Linux:** put a `.desktop` file into `~/.config/autostart/`.
  - `.deb` / `.rpm`: `cp /usr/share/applications/diya.desktop ~/.config/autostart/`
  - AppImage: create `~/.config/autostart/diya.desktop` containing

    ```ini
    [Desktop Entry]
    Type=Application
    Name=Diya
    Exec=/full/path/to/Diya.AppImage
    ```

To remove: delete the entry (Login Items list, the shortcut, the `.desktop` file).

## Build from source

Use Node.js 22.24.0 (`.nvmrc`) and npm 10.9.9 to match CI.

```sh
node scripts/check-dependencies.mjs
npm ci --ignore-scripts --no-audit --no-fund
npm audit signatures
npm run prepare
npm run native:rebuild:node
npm start          # build and run
npm run check      # lint (code, Markdown, YAML) + typecheck + format + tests
npm run e2e        # the real app against an in-memory Disk (needs a display)
npm run dist       # installers for the current OS into release/
```

`YADISK_USER_DATA=<dir>` moves the app data folder (useful for a separate test profile).

Sign-in needs your own application's ID: `YADISK_CLIENT_ID=<id> npm start`, or type it on the
sign-in screen ([docs/SIGN_IN.en.md](docs/SIGN_IN.en.md)). Release process:
[docs/RELEASING.en.md](docs/RELEASING.en.md). Architecture:
[docs/ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md). Contributing:
[CONTRIBUTING.en.md](CONTRIBUTING.en.md) (AI assistants: [AGENTS.md](AGENTS.md)).

## Where the app keeps its data

Everything is in the app data folder; nothing is stored in the registry or elsewhere.

| OS      | Folder                               |
| ------- | ------------------------------------ |
| macOS   | `~/Library/Application Support/diya` |
| Windows | `%APPDATA%\diya`                     |
| Linux   | `~/.config/diya`                     |

| File                | What it is and why it exists                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token.bin`         | Your Yandex access and refresh tokens, encrypted with the OS keystore (Keychain, DPAPI, GNOME Keyring/KWallet). If no keystore is available the token is not saved.                                                                                                                                                                                                                                                                           |
| `client-secret.bin` | The client secret of your Yandex application, encrypted with the OS keystore (not saved at all if there is no keystore). Only sent to Yandex when signing in.                                                                                                                                                                                                                                                                                 |
| `settings.json`     | The OAuth application ID you typed in, if any, the interface language you fixed, and a random device ID that Yandex requires for the sign-in. No passwords, no tokens.                                                                                                                                                                                                                                                                        |
| `sync.db`           | SQLite database: the sync pair (local folder ⇄ Disk folder) and what each file looked like after the last sync. Without it the next run cannot tell a deletion from a new file, so it is rebuilt cautiously, never by deleting.                                                                                                                                                                                                               |
| `logs/`             | `diya.log` (over 5 MB it moves to `diya.log.1`, one older copy is kept): API calls, transfers and sync decisions, recorded at `debug` level by default (the level chosen in the log window is not saved between runs). Tokens and signed links are redacted, file names and paths are not: read it before you pass it on. Recording at `trace` adds whole Disk responses: never pass such a file on. Shown in the log window; safe to delete. |

Theme choice is kept in the app's browser storage inside the same folder. The sync folder you
chose holds your files; the app adds nothing to it except conflict copies.

**Sign out** in Settings deletes `token.bin`. To remove the app's local data, quit Diya and delete
its app data folder. Do not delete the sync folder: it contains your files.

To revoke the app's access on Yandex's side, remove it from the applications with
access to your account in your Yandex ID security settings.

Set `YADISK_USER_DATA` to use another folder (portable use, tests).

## Yandex Disk integration

![Yandex Disk](assets/brand/yandex-disk-icon.png) Uses the official Yandex Disk REST API and
Yandex OAuth. An independent community project, **not affiliated with Yandex**.

"Yandex", "Yandex Disk" and the Yandex Disk logo are trademarks of Yandex. The logo marks the
integration with the service only (as the [API terms](https://yandex.ru/legal/disk_api/) and the
[brand guidelines](https://360.yandex.ru/brand/) require); it is not this application's logo and
is not covered by the MIT license ([assets/brand/NOTICE.md](assets/brand/NOTICE.md)).

- Sign-in uses standard Yandex OAuth in the system browser; the app never sees the Yandex
  password. Tokens stay on the device and are sent only to Yandex.
- At most 20 requests per second (the API terms allow 40); only your own files, at your request.
- No servers, accounts, analytics or telemetry.
- No Yandex application ID, secret or token ships with the app: each user registers their own
  application at [oauth.yandex.com](https://oauth.yandex.com/) and is its owner under the API
  terms ([docs/SIGN_IN.en.md](docs/SIGN_IN.en.md)). The application secret stays on the computer,
  encrypted.
- The Disk's terms of use apply to the account: <https://yandex.ru/legal/disk_termsofuse/>.

## Limitations

- One sync pair.
- The Disk has no change feed, so Disk-side changes are picked up by polling: within about a
  minute, and the whole folder tree is re-read every 30 minutes. Local changes are noticed at once.
- No automatic updates: the app never looks for a new version. Download it from
  [Releases](https://github.com/pavel-shvagirev/diya_app/releases) and install it over the old one
  (settings and sync state are kept).

## License

[MIT](LICENSE). Bundled font: JetBrains Mono (SIL OFL), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
