# Architecture

Electron layers (preload runs in the renderer process):

| Layer    | Where          | Role                                                                                                                               |
| -------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Main     | `src/main`     | Yandex Disk API, sync, tokens, windows, tray, menus. Node.js.                                                                      |
| Preload  | `src/preload`  | Exposes a typed `window.api` (`contextBridge`); bundled to CommonJS by esbuild because a sandboxed preload cannot load ES modules. |
| Renderer | `src/renderer` | React + Zustand UI. Sandboxed, no Node access.                                                                                     |
| Shared   | `src/shared`   | IPC channel names, types, path/URL validation, feature switches.                                                                   |

## Main process

- **`main.ts`** — start-up and lifecycle: creates the services below, wires IPC, tray and menus,
  single-instance lock, quit handling. Excluded from unit coverage; the e2e run covers it.
- **`yandex-api.ts`** — REST client for `https://cloud-api.yandex.net/v1/disk` (list with
  pagination, the flat list of all files, upload/download links, copy/move/delete/mkdir,
  publish/unpublish, trash with its folders and restore under a new name, operations). Retries
  429/5xx with backoff except for DELETE, polls 202 operations on the API origin and on 401
  tries a token refresh once before signing out. Sync calls take an optional `AbortSignal`.
- **`network.ts`** — makes every `fetch` of the main process go through undici 8 (HTTP/1.1), because
  the client bundled with Electron 45 can crash the process while a download is being written
  (nodejs/undici#5360). Called first in `main.ts`.
- **`oauth.ts`, `auth-service.ts`, `app-config.ts`, `token-store.ts`** — sign-in by the Yandex OAuth
  _device flow_ (code shown in the app, confirmed in a browser; no redirect URI; the user's own
  application ID and secret), token refresh, Client ID resolution (typed → `YADISK_CLIENT_ID`;
  builds carry no ID), encrypted session file. The secret comes from memory, encrypted storage
  or `YADISK_CLIENT_SECRET`, in that order.
- **`language.ts`** — the interface language (system / ru / en, kept in `settings.json`): native
  menus read it, pages get it as `?lang=` when loaded, so a change reloads the windows. Strings live
  in `src/renderer/lib/strings.ts` (pages) and `menu-strings.ts` (menus, tray).
- **`transfer.ts`** — streaming upload/download with byte progress; downloads go to `*.part`
  and are renamed on success.
- **`sync-engine.ts`, `sync-db.ts`, `fs-watcher.ts`, `remote-storage.ts`, `sync-control.ts`** —
  see below.
- **`ipc-handlers.ts`** — every `window.api` call; validates paths and arguments ("show in
  folder" only for the sync folder and the app data folder).
- **`logger.ts`, `log-window.ts`** — ring buffer (5000 entries) + file (over 5 MB it moves to
  `diya.log.1`, at start and while running), redaction, the log window. The recording level is
  `debug` by default and is not stored in settings; turning on `trace` writes a warning into the log
  and the window shows a red banner.
- **Windows and menus:** `window-holder.ts` (re-creates the main window on demand), `quit-guard.ts`
  with `hint-window.ts` (double Cmd/Ctrl+Q), `tray.ts`, `startup.ts` (start in the tray or with the
  window; the macOS Dock icon exists only while a window is open; the notice about a second launch
  of another version), `app-menu.ts`, `about.ts` (About dialog), `quit-key.ts` (the guarded
  Cmd/Ctrl+Q inside windows), `app-icon.ts` (window and Dock icon), `menu-strings.ts`,
  `security.ts` (navigation guard, CSP, `safeStorage` wrapper).

## Sync

One pair (local folder ⇄ Disk folder). Enabling sync starts a run. A 60 s timer, local events
(debounced for 1.5 s) and "sync now" trigger further runs.

1. Read the last agreed state from `sync_state` in `sync.db` (SQLite), scan locally and obtain
   the Disk tree (folder walk, flat list or cached list). Both scans skip names starting with
   `.` or ending in `.part`.
2. Compare each path with the saved state. Planned actions and their reasons are logged at
   `debug`; `trace` adds per-path metadata and unchanged file checks.
3. Create folders, process files, then delete. After an upload, sync requests metadata. If the
   size differs and the local file is unchanged, it reports an error and tries to trash the Disk
   copy. If metadata is unavailable, sync records the local size and an unknown Disk timestamp,
   adopting the timestamp when Disk later reports the matching size.

The engine lists up to four folders at once. On error it waits for the remaining responses in the
batch and never plans from a partial tree. Consecutive downloads run in batches of up to three.
Uploads, conflicts and deletions remain serial. A Trash restore requests a full scan when sync is
active, respecting the normal gap between runs.

Downloads with the same NFC-normalised, lowercased target path never share a batch.

Runs are kept at least 5 s apart ("sync now" is exempt and starts at once), and a timer tick during
a run queues nothing. An operation that fails with 429 or 5xx (except 507) is held back by path
for 1 min, then 2, 4 … up to 30 min. Skipped operations still count as failures. A pause (`stop()`)
signals cancellation via the run's `AbortSignal`. Listings and transfers can be interrupted;
retry sleeps may still finish. Downloads clean up their partial files on failure. A cancelled run
is marked paused, not finished or failed. Pausing during the 5 s gap
cancels the run waiting there, and quitting the app pauses too. A "sync now" click during a run
queues no repeat.

**Reading the Disk.** A folder walk requests pages of up to 200 entries per folder. If a non-root
sync folder returns 404, sync creates it and lists it again. Only whole-Disk sync (`/`) can use
`RemoteStorage.listAllFiles` (`GET /v1/disk/resources/files`). It walks folders on the first run,
on "sync now", after 30 minutes (`fullScanMs`) and after invalidation. HTTP 400 on the flat list
switches to a walk immediately and until the engine is reconfigured. Flat runs request only
sync fields (`fields`) in pages of up to 1000 files until an empty page, unless the cache applies.
Paths imply folders. Previously known folders absent from these paths are tentative: their presence
in memory alone cannot trigger creation. Planning checks up to 25 such tracked folders per run
with `stat`; a 404 indicates deletion on Disk. A folder deleted locally is listed again
before it can be moved to the Disk trash. An empty folder created on the Disk in
between is seen at the next full scan. Changes made through the file manager (delete, copy, move,
new folder, upload, restore from the trash) call `SyncEngine.invalidateRemote()`, so the next run
reads the whole tree. The list is read page by page while the Disk changes, so a file can slip
through: a file that is only _missing_ from a flat list is deleted locally only after a `stat`
responds with 404. Any other failure of the flat list ends the run. A sync folder other than `/`
always walks its folders.

**Revision.** Before fetching the flat list, sync asks `GET /v1/disk/` for the undocumented
`revision`. A matching cached revision lets sync reuse the list, not skip deletion checks or
scheduled walks. Reading it before pagination lets the next run detect a revision change during
pagination. An empty folder need not change the revision, so a walk is still needed to find it.
A walk, a file manager mutation or a sync write invalidates the cache. A missing, invalid or
unavailable revision forces a fresh list; sync caches it only with a positive integer revision
and MD5 for every file.

**Folders.** A folder seen on both sides at a run is recorded in `sync_state`. A recorded folder
that is missing on one side was deleted there, and the deletion is carried to the other side (the
Disk trash, or the system trash), but only if nothing is left inside that was
not deleted too. New or changed entries in the scan can cause the missing folder to be recreated.
Before trashing a local folder, sync checks for remaining entries, including hidden ones, ignoring
only `.DS_Store`, `Thumbs.db` and `desktop.ini`. A new folder is created on the other side.
Absence from a flat list alone never proves folder deletion.

**Deleting on the Disk.** Sync checks individual files with `stat` and lists each folder of an
approved subtree without filtering. A mismatch or a change in Disk revision cancels the group.
Without a revision, nested trees are checked again in reverse order. The API has no conditional
folder DELETE: changes after the last check can still be included. One request preserves the tree.
Sync rechecks the local root and confirms the local path is still absent. Before sending DELETE,
it removes the exact planned paths from `sync_state` in one SQLite transaction.
If the transaction fails, nothing is sent. After a crash or an unconfirmed request, a surviving or
restored copy is treated as new and downloaded, not deleted again. This can undo a local deletion.

**File comparison.** On first seeing a file on both sides, sync compares sizes, then MD5 for
matching sizes (waiting if Disk has no digest yet). Later runs compare size and modification time
on each side, allowing 2 ms for local timestamps. Sync defers new or changed local files less than
2 s old. On conflict, the local version moves to a conflict copy for a later upload and the Disk
version takes the original name.

**Deletion guard.** Before execution, `guardDeletes` refuses the entire run if the plan contains
at least 10 `deleteLocal` operations and they exceed half the saved entries (files and folders).
`deleteRemote` does not count towards this threshold. A missing local root, a non-directory or a
symlink in its place stops the scan regardless of the count.

### Why sync is a periodic comparison, not a change journal

Chosen for reliability while the project is young; it is a decision about the current stage,
not a claim that it is the best design.

- **State is derived, not replayed.** The watcher prompts a comparison; it is not the source of
  truth. After a missed event or a restart, a later scan can rediscover differences without a
  persistent event cursor. File decisions are per path; folder deletion also depends on descendants
  (`tests/main/sync-engine.test.ts`).
- **The Disk API has no whole-Disk change feed.** A changed revision can mean rereading the entire
  flat list even for a small edit. A full walk remains the reference for empty folders. The timer
  is not a latency guarantee: a tick during a long run is skipped.
- **Deletion requires evidence.** A tracked file must be missing on one side and unchanged on the
  other. Flat runs recheck local deletion candidates on Disk; remote deletions use the checks above.
  A future change feed could drive the same planner, with periodic comparison to recover from a
  lost cursor.

## Reliability of the API layer

- Every API request has a timeout (30 s, body included). Only reads (GET) are repeated after a
  network failure; a lost response to a write may hide a write that happened. Except for DELETE,
  429 and 5xx are retried with backoff. `Retry-After` (seconds or date) takes priority, up to 1 min.
- Errors are `YandexApiError` (`api-error.ts`): `status`, the API `error` id and `description`.
  Code branches on `errorStatus()`, never on message text.
- A 202 is polled only when its link is an operation status link on the API origin
  (`/v1/disk/operations?id=…` or `/v1/disk/operations/<id>`). For DELETE, a 202 without a
  valid operation link is an error.
- Transfers (`transfer.ts`) allow 30 s to connect, 60 s without progress and 5 min for a response
  after sending the upload body. Uploads retry with a fresh link after 500/503
  or connection failure. Before renaming a download, Diya checks the reported size, MD5 and
  positive `Content-Length` when available. Cancellation interrupts transfers and prevents retries.
- Uploads above 50 GiB are rejected locally. A new upload of 64 MiB or more first reads the free
  space (`GET /v1/disk/`) and fails at once with 507 and the numbers if the file cannot fit; if
  the quota cannot be read the upload goes on and the Disk decides. A 507 is not held back by the
  sync engine: the next run tries again.

## Security model

The renderer is sandboxed with context isolation and CSP. `security.ts` applies the same URL
rules to navigation and IPC senders (`isTrustedSender`): `file:` paths ending in
`/renderer/index.html` or `/renderer/log.html`, or the configured development server origin.
New windows from page scripts, webviews and permission requests are denied. Packaged builds set
Electron fuses to disable `runAsNode`, `NODE_OPTIONS` and inspector arguments, load the app only
from asar and enable embedded asar integrity validation.

See [Security policy](../SECURITY.en.md) for credential storage, transfer links, log redaction,
external links and sync folder restrictions (`sync-folder.ts`). Disabled features are refused in
the main process, not just hidden in the UI (`src/shared/features.ts`).

## Tests

`tests/contract` runs the client against the response examples of the official reference
(`official-examples.ts` cites the page of each); add an example there before relying on a new
shape.

`npm test` (Vitest, happy-dom). Main-process modules are tested with injected dependencies; the
transfer layer additionally against a real local HTTP server; renderer stores and components with
Testing Library. API response shapes in tests come from the official documentation.

Coverage is measured by Vitest's v8 provider (thresholds in `vitest.config.ts`: 99 % of
statements and lines, 97 % of functions, 95 % of branches). The measurement is AST-aware: the body
of an arrow function that no test calls (a click handler in JSX) counts as uncovered, so every
handler needs a test that triggers it. Thresholds are raised with the tests, never lowered.

`npm run e2e` (`e2e/smoke.cjs`) starts the real app against an in-memory Disk
(`e2e/fake-disk.cjs`) with a throw-away profile and checks sign-in, browsing, create/delete/restore,
sync and the language switch; it needs a display (CI runs it on Linux under `xvfb-run`,
`npm run e2e:run -- --no-sandbox`).
