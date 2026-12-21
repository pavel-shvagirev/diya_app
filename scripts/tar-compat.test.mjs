// Exercise the CommonJS tar APIs used by app-builder-lib and node-gyp on each CI host.
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const fromBuilder = createRequire(require.resolve('app-builder-lib'));
const fromRebuild = createRequire(require.resolve('@electron/rebuild'));
const fromGyp = createRequire(fromRebuild.resolve('node-gyp'));

test('builder and node-gyp use the reviewed tar version', () => {
  assert.equal(fromRebuild('node-gyp')().version, '13.2.0');
  for (const load of [fromBuilder, fromGyp]) {
    assert.equal(load('tar/package.json').version, '8.1.9');
  }
});

test('builder creates and extracts an archive; node-gyp streams selected headers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'diya-tar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'headers.tar.gz');
  const cwd = join(dir, 'input');
  const out = join(dir, 'unpacked');
  const headers = join(dir, 'headers');
  for (const path of [cwd, out, headers]) await mkdir(path);
  await writeFile(join(cwd, 'node.h'), 'fixture');
  await writeFile(join(cwd, 'notes.txt'), 'notes');
  const tar = fromBuilder('tar');
  await tar.create({ cwd, file, portable: true, prefix: 'node', gzip: true }, ['.']);
  await tar.extract({ file, cwd: out, strip: 1 });
  assert.equal(await readFile(join(out, 'notes.txt'), 'utf8'), 'notes');
  const source = createReadStream(file);
  await fromGyp('tar').extract({
    input: source.iterator({ destroyOnReturn: false }),
    cwd: headers,
    strip: 1,
    filter: path => path.endsWith('.h'),
  });
  assert.equal(await readFile(join(headers, 'node.h'), 'utf8'), 'fixture');
  await assert.rejects(readFile(join(headers, 'notes.txt')), { code: 'ENOENT' });
});
