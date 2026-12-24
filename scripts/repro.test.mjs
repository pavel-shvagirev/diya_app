import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare } from './repro.mjs';

function pair(t) {
  const dir = mkdtempSync(join(tmpdir(), 'repro-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return ['a', 'b'].map(side => {
    const root = join(dir, side);
    const resources = join(root, 'win-unpacked', 'resources');
    mkdirSync(join(resources, 'app.asar.unpacked'), { recursive: true });
    writeFileSync(join(resources, 'app.asar'), 'payload');
    writeFileSync(join(resources, 'app.asar.unpacked', 'sqlite.node'), 'native');
    writeFileSync(join(root, 'sample.cdx.json'), '{}');
    writeFileSync(join(root, 'setup.exe'), side);
    return root;
  });
}

test('container differences are explicit, not a byte reproducibility claim', t => {
  const [a, b] = pair(t);
  assert.deepEqual(compare(a, b).differentInstallers, ['setup.exe']);
  writeFileSync(join(b, 'setup.exe'), 'a');
  assert.deepEqual(compare(a, b).differentInstallers, []);
  assert.throws(() => compare(a, a));
  rmSync(join(b, 'setup.exe'));
  assert.throws(() => compare(a, b));
});

test('reject changed payloads, extra resources, changed SBOM and missing inputs', t => {
  const [a, b] = pair(t);
  for (const path of [
    'win-unpacked/resources/app.asar',
    'win-unpacked/resources/app.asar.unpacked/sqlite.node',
    'win-unpacked/resources/extra',
    'sample.cdx.json',
  ]) {
    const file = join(b, path);
    writeFileSync(file, 'changed');
    assert.throws(() => compare(a, b), /Mismatch/);
    rmSync(file);
    const source = join(a, path);
    if (!path.endsWith('extra')) writeFileSync(file, readFileSync(source));
  }
  for (const dir of [a, b]) rmSync(join(dir, 'sample.cdx.json'));
  assert.throws(() => compare(a, b));
});
