# Security policy

[English](SECURITY.en.md) · [Русский](SECURITY.md)

## Reporting a vulnerability

Please **do not** open a public issue. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability") on this repository. Include the version, the
operating system, and steps to reproduce.

## Supported versions

Only the latest release gets fixes. Reports are handled on a best-effort basis; no response time
is promised.

## Scope and design

- The renderer runs sandboxed with context isolation and no Node access. It calls the main
  process through the typed `window.api` bridge. IPC handlers check the sender frame URL against
  the navigation rules and validate arguments.
- Diya uses Electron `safeStorage` to encrypt the client secret (`client-secret.bin`) and OAuth
  session (`token.bin`). If encryption is unavailable or the backend is `basic_text` or `unknown`,
  Diya does not save these credentials. The Client ID is a setting, not a secret.
- The logger masks sensitive fields, recognised credentials in messages and query strings on
  non-API links. It requests owner-only permissions for new log directories (`0700`) and log
  files (`0600`) where supported. Names and paths can appear at any level. `trace` adds Disk
  response data, which may be truncated. Review and redact logs before sharing them privately.
- The access token goes only to `https://cloud-api.yandex.net`; the client secret and refresh
  token only to `https://oauth.yandex.ru` / `.com`. File transfers use separate HTTPS links
  supplied by Disk, without the OAuth header. Diya sends no telemetry.
- External links from the renderer and OAuth confirmation links use HTTPS and Yandex domain
  allow-lists. The About dialog can also open the project's fixed GitHub URL.
- When configuring sync, Diya rejects filesystem roots, the home folder and its ancestors,
  listed system directories and their descendants, and any overlap with app data. Sync skips
  symbolic links and paths beneath them. Manual uploads reject selected symlinks and skip them
  inside folders. Downloads are checked against size and MD5 when provided.
- Creating public links is disabled (`FEATURES.publicLinks`) and refused in the main process.
  Existing links can still be revoked.
- "Show in folder" accepts the sync and app data folders and paths inside them.

## Compromised dependency or build

1. Stop releases and clear `DIYA_RELEASE_REVIEW`. Do not run suspect packages. Use the private
   reporting channel above, not a public issue.
2. Preserve commit IDs, run and artifact IDs, digests, logs and SBOMs privately. Never post paths,
   tokens or personal data. Identify affected versions, platforms and access.
3. Restrict access, revoke affected credentials and review permission, tag and Actions changes.
   If OAuth access is at risk, advise users to revoke access through Yandex ID.
4. Restore reviewed inputs through a PR. On a clean runner without old caches, repeat checks,
   packaging, inventory comparisons and provenance verification.
5. Never replace published files. Identify unsafe versions and a safe replacement in a GitHub
   advisory and new release notes. Notify users, explain recovery steps and document the cause.
