import assert from 'node:assert/strict';
import { test } from 'node:test';
import { posix, win32 } from 'node:path';
import { archiveReader, inventory } from './sbom.mjs';

test('ASAR lookup uses native separators without changing SBOM names', () => {
  const entry = 'node_modules/better-sqlite3/package.json';
  for (const platform of [win32, posix]) {
    const extract = (archive, path) => {
      assert.equal(archive, 'app.asar');
      assert.equal(path, platform.normalize(entry));
      return 'fixture';
    };
    assert.equal(archiveReader('app.asar', extract, platform.sep)(entry), 'fixture');
  }
});

test('packaged inventory rejects missing native files, fonts and changed modules', () => {
  const files = ['node_modules/foo/package.json', 'foo.node', 'foo.woff2'];
  const info = { foo: '1' };
  const read = path =>
    Buffer.from(path.endsWith('.json') ? JSON.stringify({ name: 'foo', version: '1' }) : 'fixture');
  const expected = {
    'foo.node': 'f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d',
  };
  const verify = (paths = files, versions = info) =>
    inventory(paths, read, versions, expected, { 'foo.woff2': read('foo.woff2') });
  assert.equal(verify().length, 2);
  for (const path of files) assert.throws(() => verify(files.filter(p => p !== path)));
  assert.throws(() => verify(files, { foo: '2' }));
  assert.throws(() => verify([...files, 'extra.node']));
});
