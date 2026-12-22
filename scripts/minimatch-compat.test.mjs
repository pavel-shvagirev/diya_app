import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('app-builder-lib'));
const universal = createRequire(builder.resolve('@electron/universal'));
const parser = createRequire(require.resolve('@typescript-eslint/typescript-estree'));

test('packaging and lint consumers resolve the reviewed minimatch', () => {
  for (const consumer of [builder, universal, parser]) {
    assert.equal(consumer('minimatch/package.json').version, '11.0.19');
  }
  const { minimatch } = universal('minimatch');
  assert.ok(minimatch('bin/x64.node', '*.node', { matchBase: true }));
  assert.ok(!minimatch('bin/x64.js', '*.node', { matchBase: true }));
});

test('builder includes native modules but excludes build intermediates', () => {
  const { FileMatcher } = require('app-builder-lib/out/fileMatcher');
  const root = process.cwd();
  const patterns = require('../package.json').build.files.filter(p => p.startsWith('!'));
  const filter = new FileMatcher(root, root, s => s, ['**/*', ...patterns]).createFilter();
  const accepts = path =>
    filter(join(root, 'node_modules/better-sqlite3', path), { isDirectory: () => false });
  assert.ok(accepts('prebuilds/win32-x64.node'));
  assert.ok(!accepts('build/Release/addon.vcxproj'));
  assert.ok(!accepts('src/native.cc'));
  assert.ok(!accepts('README.md'));
});
