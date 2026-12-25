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
  delete to the Disk trash, browse the Trash tree, restore files and folders (including their
  contents) under the original or a new name, delete forever, empty trash. Right-click Trash in
  the sidebar to empty it or a folder inside it to open, restore or permanently delete it.
- **Sync:** one pair "local folder ⇄ Disk folder", two-way, every 60 s and on local changes. A file
  changed on both sides keeps both versions (`name (conflict copy YYYY-MM-DD HH-mm).ext`;
  "конфликтная копия" in the Russian interface). Deletions on one side move the file or folder to
  the trash of the other side. A run that would delete a suspicious share of local files is refused.
  If the local sync folder is unavailable, restore the original folder or reconnect the drive.
  Do not replace it with an empty folder. Pause/resume from the tray.
- **Log window** (`Ctrl/Cmd+Shift+L`): API calls, transfers and sync decisions with reasons;
  category filters, search and separate display and recording levels. Tokens and signed links
  are redacted, but file names and paths are not. Read logs before sharing them. Never share
  `trace` logs: they include Disk response data, even though large responses are truncated.
- **Second launch:** only one copy runs per data folder. Installed and portable/AppImage builds
  share the default folder. Starting another copy brings the running window forward. If versions
  differ, a message explains which version stays open and how to switch.
- **Tray:** closing the window keeps sync running when the tray is available. On macOS the Dock
  icon disappears with the last window. Choose **Open** in the tray menu to bring the window back.
  Press `Ctrl/Cmd+Q` twice within 3 seconds to quit. With a saved session, a configured sync pair
  (even if paused) and a tray icon, Diya starts in the tray and requests a system notification;
  otherwise it opens the window.
- **Settings → Appearance:** theme and language follow the system by default. Choose light or dark
  mode and English or Russian. Changing the language reloads the interface without restarting Diya.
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
- Linux (x64 or arm64, built on Ubuntu 26.04): use DEB for Ubuntu or RPM for RPM-based distributions.
  For AppImage, mark the verified file as executable in its properties and open it.

## Sign in

Register your own free application at Yandex once. Enter its ID and secret, press **Save**, then
**Sign in with Yandex**. Paste the code shown in Diya on the Yandex page that opens and allow
access. You can also paste an existing token without entering the ID or secret.
Step by step: [docs/SIGN_IN.en.md](docs/SIGN_IN.en.md).

The session is stored encrypted with the operating-system keystore (Keychain, DPAPI, or the
libsecret/KWallet keyring on Linux). Without a keystore Diya saves neither the session nor the
secret, so you need to sign in on each start.

## Using it

- **Sync:** Settings (`Ctrl/Cmd+,`) → choose an existing, dedicated local folder and a Disk folder
  → _Apply and start_. The local folder cannot be a drive root, your home folder or its ancestor,
  or overlap Diya’s data folder. Some system folders are also blocked.
- **Files:** double-click or `Enter` opens a folder or downloads a file; `F2` renames,
  `Ctrl/Cmd+A` selects all. `Delete` or `Backspace` asks to move items to Trash, or **delete them
  permanently** in Trash. Right-click for the full menu.
- **About:** Diya → About Diya (Help → About Diya on Windows and Linux): version and repository link.
- **Where data lives:** see [Where the app keeps its data](#where-the-app-keeps-its-data).

## Launch at login

Diya has no built-in startup option. Add it to the system's startup list. The same tray rules apply.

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

Use Node.js 22.24.0 (`.nvmrc`) and npm 10.9.9 to match CI. Before `npm start`, set
`YADISK_USER_DATA` to a separate test directory and use a dedicated test sync folder.
Otherwise Diya uses the installed app’s profile.

```sh
node scripts/check-dependencies.mjs
npm ci --ignore-scripts --no-audit --no-fund
node scripts/audit-signatures.mjs  # npm audit signatures and provenance checks (as in CI)
npm run prepare
npm run native:rebuild:node
npm run check      # lint (code, Markdown, YAML) + typecheck + format + tests with coverage
npm start          # build and run
npm run e2e        # the real app against an in-memory Disk (needs a display)
npm run build && npm run native:rebuild:electron
npm run dist       # installers for the current OS into release/
```

For device sign-in, enter your application ID and secret on the sign-in screen or set
`YADISK_CLIENT_ID` and `YADISK_CLIENT_SECRET` ([docs/SIGN_IN.en.md](docs/SIGN_IN.en.md)). Release process:
[docs/RELEASING.en.md](docs/RELEASING.en.md). Architecture:
[docs/ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md). Contributing:
[CONTRIBUTING.en.md](CONTRIBUTING.en.md) (AI assistants: [AGENTS.md](AGENTS.md)).

## Where the app keeps its data

Default app data folders:

| OS      | Folder                               |
| ------- | ------------------------------------ |
| macOS   | `~/Library/Application Support/diya` |
| Windows | `%APPDATA%\diya`                     |
| Linux   | `~/.config/diya`                     |

| File                | What it is and why it exists                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token.bin`         | Your Yandex access and refresh tokens, encrypted with the OS keystore (Keychain, DPAPI, GNOME Keyring/KWallet). If no keystore is available the token is not saved.                                                                                                                                                                                                                                  |
| `client-secret.bin` | The client secret of your Yandex application, encrypted with the OS keystore (not saved without one). Sent only to Yandex OAuth to obtain or refresh tokens.                                                                                                                                                                                                                                         |
| `settings.json`     | The OAuth application ID you typed in, if any, the interface language you fixed, and a random device ID that Yandex requires for the sign-in. No passwords, no tokens.                                                                                                                                                                                                                               |
| `sync.db`           | SQLite database: the sync pair and the last known state of each synced item. If the database is lost, you must configure the pair again. Without the previous state, Diya cannot distinguish a deletion from a new file.                                                                                                                                                                             |
| `logs/`             | `diya.log` records API calls, transfers and sync decisions. At 5 MiB it rotates to `diya.log.1` (one backup). Recording resets to `debug` on startup. File names and paths are visible even with tokens and signed links redacted. Review before sharing; never share `trace` logs with Disk response data. Clearing the log window does not delete the file. You can delete it after quitting Diya. |

Theme choice is kept in the app's browser storage inside the same folder. The sync folder holds
your files, including conflict copies. Downloads use temporary `.part` files.

**Sign out** in Settings deletes `token.bin` but keeps the application ID, secret and sync pair.
An enabled pair resumes on sign-in. Pause sync before switching accounts. To remove the app's
local data, quit Diya and delete its data folder. Do not delete the sync folder: it contains your files.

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
- Diya schedules Disk API requests at least 50 ms apart (20 per second; the API terms allow 40).
  Enabled sync runs automatically in the background.
- No servers, accounts, analytics or telemetry.
- No Yandex application ID, secret or token ships with the app: each user registers their own
  application at [oauth.yandex.com](https://oauth.yandex.com/) and is its owner under the API
  terms ([docs/SIGN_IN.en.md](docs/SIGN_IN.en.md)).
- The Disk's terms of use apply to the account: <https://yandex.ru/legal/disk_termsofuse/>.

## Limitations

- One sync pair.
- Sync skips local symbolic links and names starting with `.` or ending in `.part` on either side.
- Diya polls Disk every 60 seconds when idle. For a subfolder it reads the tree on each run.
  For the whole Disk it normally uses a file list between full scans, reusing it if the Disk
  revision is unchanged. New empty folders may have to wait for the next full scan (normally
  every 30 minutes). To check sooner, choose **Sync now** in Settings. Local changes trigger
  a check after a short delay; Diya waits for recently written files to settle.
- No automatic updates: the app never looks for a new version. Download it from
  [Releases](https://github.com/pavel-shvagirev/diya_app/releases) and install it over the old one
  (settings and sync state are kept).

## License

[MIT](LICENSE). Bundled font: JetBrains Mono (SIL OFL), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
