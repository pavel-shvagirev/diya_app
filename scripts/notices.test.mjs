import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { copyNotices, verifyNotices, verifyPackagePaths, verifyMetadata } from './notices.mjs';

test('only project attribution in the application manifest and package settings', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  verifyMetadata(pkg, pkg);
  assert.throws(() => verifyMetadata(pkg, { ...pkg, author: 'Fixture' }));
  pkg.build.linux.maintainer = 'Fixture';
  assert.throws(() => verifyMetadata(pkg, pkg));
});

test('exclude Windows build records and private files from distributions', () => {
  verifyPackagePaths(['/node_modules/better-sqlite3/prebuilds/win32-x64.node']);
  for (const path of [
    String.raw`\node_modules\better-sqlite3\build\better_sqlite3.vcxproj`,
    '/node_modules/better-sqlite3/build/Release/obj/test_extension/test_extension.recipe',
    '/dist/main/main.js.map',
    '/dist/.env.local',
    '/plans/report.md',
    '/dist/private.db-wal',
    '/dist/logs/diya.log.1',
    '/dist/client-secret.bin',
    '/dist/token.bin',
    '/dist/settings.json',
  ])
    assert.throws(() => verifyPackagePaths([path]), /Unexpected package entry/);
});

test('packaged notices must match the source files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'diya-notices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => verifyNotices(dir), /ENOENT/);
  copyNotices(dir);
  verifyNotices(dir);
  writeFileSync(join(dir, 'JetBrainsMono-OFL.txt'), 'truncated');
  assert.throws(() => verifyNotices(dir), /JetBrainsMono-OFL/);
});
