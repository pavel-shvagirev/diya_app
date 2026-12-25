# Design system

Visual contract for the renderer: flat, compact, sharp. Plain CSS custom properties, no UI
framework, no JS theming engine.

## Principles

1. **Dense, not roomy.** 13 px base text, 22 px rows, 24 px controls, compact toolbar buttons
   with hints. Small elements carry the information; whitespace is a separator, not decoration.
2. **Sharp.** 2 px control radius (3 px for floating panels), 1 px hairlines, no gradients, one
   small popup shadow.
3. **Tokens, not literals.** Components use `var(--ui-*)`; raw hex/rgba in `.tsx` is a bug.
   Colours live only in `src/renderer/styles/themes.css`.
4. **System theme by default.** `color-scheme: light dark` + `light-dark()` follow the OS live
   without JS. `data-theme="light|dark"` on `<html>` is an explicit override (`themeStore`).
5. **Numbers in monospace.** Modified, Size, Type and the sync folder paths use JetBrains Mono
   (bundled, SIL OFL). The status bar uses tabular figures; UI text uses the system font.
6. **Accessibility targets.** Aim for WCAG AA contrast in both themes and visible keyboard focus
   (1 px `:focus-visible` outline in `app.css`). Give icon-only buttons a visually hidden label
   or an `aria-label`.

## Tokens

| Token                               | Light                 | Dark                  | Use             |
| ----------------------------------- | --------------------- | --------------------- | --------------- |
| `--ui-bg`                           | `#ffffff`             | `#0d1117`             | window, content |
| `--ui-bg-card`                      | `#f6f8fa`             | `#010409`             | chrome, panels  |
| `--ui-bg-subtle`                    | `#f6f6f6`             | `#1a1e24`             | soft fills      |
| `--ui-text-primary`                 | `#1f2328`             | `#e6edf3`             | body text       |
| `--ui-text-secondary` / `-tertiary` | `#656d76` / `#6e7781` | `#9198a1` / `#7d8590` | hierarchy       |
| `--ui-stroke`                       | `#d0d7de`             | `#30363d`             | hairlines       |
| `--ui-accent` / `--ui-accent-fg`    | `#0053fd` / `#fff`    | `#4a84fe` / `#161616` | primary action  |
| `--ui-accent-bg`                    | `#e3edff`             | `#17243a`             | selected rows   |
| `--ui-danger`                       | `#cf222e`             | `#f85149`             | errors          |
| `--ui-success` / `--ui-warning`     | `#1a7f37` / `#9a6700` | `#3fb950` / `#d29922` | status          |
| `--ui-radius`                       | `2px`                 |                       | controls        |

## Layout

- **Toolbar:** back / forward / up, path bar (clickable breadcrumbs), name filter, actions
  (Upload, New folder, Download, Share, Delete; Restore / Restore as… / Delete forever / Empty
  trash in the trash view, where the path bar follows folders opened inside the trash), refresh,
  settings. Upload shows its text label; secondary actions, including Empty trash, show icons
  with hidden labels. Share is available only for an existing public link, to view or revoke it.
- **Left: folder tree** (lazy, keyboard-navigable, drop target for moving items; the synced
  folder carries a badge; Trash is a separate expandable root and never a drop target).
  Width is draggable.
- **Right: table** (Name, Modified, Size, Type; sortable; folders first; multi-select with
  click / Ctrl or Cmd / Shift; context menu; double-click opens a folder or downloads a file
  outside Trash; OS files can be dropped to upload; rows can be dragged onto folders in the
  tree or table).
- **Log window:** wrapping filters (categories, display level, recording level), grouped actions
  (auto-scroll, copy visible entries, reveal the file, clear the view without changing the file),
  then a full-width search row. A warning appears while recording `trace` or while the log buffer
  still contains `trace` entries.
- **Status bar:** counts, transfers (popover with per-file progress), sync state with live
  progress (opens Settings), quota.
- **Settings** (modal): sync folders, on/off, sync now, status; appearance (theme, language);
  account.
- **Hints:** every action button has a `title`; a disabled one says what is missing.
- **Native menus:** Settings, Log and Quit are in Diya on macOS and File elsewhere. About Diya
  is in Diya on macOS and Help elsewhere. All platforms have Edit, View (Reload / DevTools only
  in development) and Window. Tray = Open, Pause/Resume sync (or "Set up sync…"), Settings,
  Quit ("Завершить" in Russian). Labels follow Settings → Appearance → Language.
- **Closing vs quitting:** Cmd/Ctrl+W (or the close button) closes the window and the app stays in
  the tray; on macOS the Dock icon goes with the last window and returns with the next one. With
  sync configured, a saved session and a tray icon, the app starts in the tray even when paused.
  Without a tray, closing the last window quits the app on Windows and Linux.
  Cmd/Ctrl+Q shows a hint and needs a second press within 3 s; the menu and tray "Quit" items are
  immediate. The visible menu item has no shortcut; a hidden accelerator handles guarded quit
  alongside the window key handler.
- **Dialogs** opened from other dialogs (folder picker from Settings) render in `.dialog-layer`
  above them; Esc closes only the topmost.
- **Sign-in screen:** one primary button once the Client ID and secret are saved; code,
  countdown and cancel while waiting, with what to do next; "Setup and token sign-in" (steps to
  create your own application, Client ID + secret, paste a token), open until both are set.
  Links to Yandex OAuth follow the interface language (.ru / .com).
- **Keyboard (table):** Up/Down, Shift+Up/Down, Home/End, Ctrl/Cmd+A, Enter (open a folder or
  download a file outside Trash), F2 (rename outside Trash), Delete/Backspace (confirm moving
  to Trash or permanent deletion in Trash), Esc (clear selection).

## Rules

- Controls: 2 px radius, 1 px `--ui-stroke` border, hover fill via `color-mix`.
- Floating panels: `--shadow-popup` plus a hairline.
- One primary (accent-filled) action per view.
- No hard-coded `#fff`, `white`, `#666` in components.
