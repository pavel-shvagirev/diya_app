// Keep legal text readable without an ASAR extractor. Never copy a dependency directory.
import { ok } from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const files = {
  'Diya.txt': 'LICENSE',
  'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md',
  'JetBrainsMono-OFL.txt': 'licenses/JetBrainsMono-OFL.txt',
  'Yandex.md': 'assets/brand/NOTICE.md',
  'node-addon-api.txt': 'node_modules/node-addon-api/LICENSE.md',
  'undici-fetch.txt': 'node_modules/undici/lib/web/fetch/LICENSE',
  'undici-milo.txt': 'node_modules/undici/lib/milo/LICENSE.md',
};
for (const name of [
  'better-sqlite3',
  'chokidar',
  'react',
  'react-dom',
  'readdirp',
  'scheduler',
  'undici',
  'zustand',
]) {
  files[`${name}.txt`] = `node_modules/${name}/LICENSE`;
}

export function copyNotices(dir) {
  mkdirSync(dir, { recursive: true });
  for (const [name, source] of Object.entries(files)) copyFileSync(source, join(dir, name));
}

export function verifyNotices(dir) {
  for (const [name, source] of Object.entries(files)) {
    const text = readFileSync(join(dir, name));
    ok(text.length && text.equals(readFileSync(source)), `Incorrect notice: ${name}`);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const resources = process.argv[2];
  if (resources) {
    verifyNotices(join(resources, 'notices'));
    const base = process.platform === 'darwin' ? resources : join(resources, '..');
    for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
      ok(readFileSync(join(base, name)).length, `Empty license: ${name}`);
    }
  } else {
    rmSync('dist/notices', { recursive: true, force: true });
    copyNotices('dist/notices');
  }
}
