# Third-party notices

## JetBrains Mono

`src/renderer/fonts/JetBrainsMono-Regular.woff2` and `JetBrainsMono-Bold.woff2`.
Copyright 2020 The JetBrains Mono Project Authors (<https://github.com/JetBrains/JetBrainsMono>).
Licensed under the SIL Open Font License, Version 1.1 — <https://openfontlicense.org>.

The font is bundled unmodified. It is not sold on its own.

## Yandex Disk icon

`assets/brand/yandex-disk-icon.png`, `src/renderer/public/yandex-disk.png`. Trademark of Yandex, not
MIT-licensed, used only to mark the integration; see
[assets/brand/NOTICE.md](assets/brand/NOTICE.md).

## Application icon

`assets/icon-pack/ios/AppIcon-1024.png` is the project's own master icon; `build/icon.png` and the
tray icons are derived from it by `scripts/make-icons.py`.

## npm dependencies

The renderer bundles React, React DOM, Scheduler and Zustand. `npm ls --omit=dev` alone does not
list those components. The application also uses better-sqlite3, node-addon-api, chokidar,
readdirp and undici (including Fetch and Milo).

Find the license texts in `resources/notices` (`Contents/Resources/notices` in the macOS app).
This folder includes Diya’s MIT license (`Diya.txt`), the full font license (`JetBrainsMono-OFL.txt`)
and the Yandex trademark notice (`Yandex.md`). Electron and Chromium notices (`LICENSE.electron.txt`
and `LICENSES.chromium.html`) are in `Contents/Resources` on macOS and in the application root on
Windows and Linux.
