// Keep legal text readable without an ASAR extractor. Never copy a dependency directory.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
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

export function verifyMetadata(source, packaged) {
  const author = { name: 'Diya contributors', email: 'noreply@example.com' };
  deepStrictEqual(source.author, author, 'Check project author');
  deepStrictEqual(packaged.author, author, 'Check packaged author');
  ok(source.build.linux.maintainer === `${author.name} <${author.email}>`, 'Check maintainer');
  ok(source.build.copyright === `Copyright © ${author.name}`, 'Check copyright');
  ok(packaged.version === source.version && packaged.name === source.name, 'Wrong package');
}

export function verifyPackagePaths(paths) {
  for (const raw of paths) {
    const path = raw.replaceAll('\\', '/').replace(/^\//, '');
    const local = /(^|\/)(?:\.etc|plans|\.env(?:\.[^/]*)?)(\/|$)/i.test(path);
    const build = /^node_modules\/better-sqlite3\/build(\/|$)/i.test(path);
    const privateFile =
      /\.(?:map|pem|p12|pfx|key|log(?:\.\d+)?|(?:sqlite3?|db)(?:-wal|-shm)?)$/i.test(path);
    const profile = /(^|\/)(?:token\.bin|client-secret\.bin|settings\.json)$/i.test(path);
    ok(!local && !build && !privateFile && !profile, 'Unexpected package entry');
  }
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
    const require = createRequire(import.meta.url);
    const { listPackage, extractFile } = createRequire(require.resolve('app-builder-lib'))(
      '@electron/asar'
    );
    const archive = join(resources, 'app.asar');
    verifyPackagePaths(listPackage(archive));
    verifyMetadata(
      JSON.parse(readFileSync('package.json', 'utf8')),
      JSON.parse(extractFile(archive, 'package.json'))
    );
    const base = process.platform === 'darwin' ? resources : join(resources, '..');
    for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
      ok(readFileSync(join(base, name)).length, `Empty license: ${name}`);
    }
  } else {
    rmSync('dist/notices', { recursive: true, force: true });
    copyNotices('dist/notices');
  }
}
