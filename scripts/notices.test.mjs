import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { copyNotices, verifyNotices, verifyPackagePaths } from './notices.mjs';

test('exclude Windows build records and private files from distributions', () => {
  verifyPackagePaths(['/node_modules/better-sqlite3/prebuilds/win32-x64.node']);
  for (const path of [
    String.raw`\node_modules\better-sqlite3\build\better_sqlite3.vcxproj`,
    '/node_modules/better-sqlite3/build/Release/obj/test_extension/test_extension.recipe',
    '/dist/main/main.js.map',
    '/dist/.env.local',
    '/plans/report.md',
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
