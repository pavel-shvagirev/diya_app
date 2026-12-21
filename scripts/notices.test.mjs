import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { copyNotices, verifyNotices } from './notices.mjs';

test('packaged notices must match the source files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'diya-notices-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => verifyNotices(dir), /ENOENT/);
  copyNotices(dir);
  verifyNotices(dir);
  writeFileSync(join(dir, 'JetBrainsMono-OFL.txt'), 'truncated');
  assert.throws(() => verifyNotices(dir), /JetBrainsMono-OFL/);
});
