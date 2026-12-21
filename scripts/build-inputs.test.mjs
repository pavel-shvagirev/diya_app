import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { checkNative, seed } from './build-inputs.mjs';
import { releaseMatrix } from './release-matrix.mjs';

test('only manual branch builds can select a single target', () => {
  const all = releaseMatrix('push', 'refs/tags/v1', 'macos-arm64');
  assert.equal(all.include.length, 5);
  assert.deepEqual(releaseMatrix('workflow_dispatch', 'refs/heads/main', 'all'), all);
  assert.deepEqual(releaseMatrix('workflow_dispatch', 'refs/heads/main', 'macos-arm64'), {
    include: [{ os: 'macos-latest', arch: 'arm64', script: 'dist:mac' }],
  });
  assert.throws(() => releaseMatrix('workflow_dispatch', 'refs/tags/v1', 'macos-arm64'));
  assert.throws(() => releaseMatrix('workflow_dispatch', 'refs/heads/main', 'unknown'));
});

test('release audit gates the matrix and only tag pushes can publish', () => {
  const yaml = readFileSync('.github/workflows/release.yml', 'utf8');
  const [before, after] = yaml.split('\n  build:');
  assert.match(before, /preflight:[^]*npm audit --include=dev --audit-level=high/);
  assert.match(after, /needs: preflight/);
  assert.match(after, /matrix: .*fromJSON\(needs.preflight.outputs.matrix\)/);
  assert.match(after, /publish:[^]*if: github.event_name == 'push' && startsWith/);
});

test('reject missing, extra or modified native modules before loading them', () => {
  const file = 'fixture.node';
  const expected = { [file]: 'a'.repeat(64) };
  for (const files of [[], [file, 'other.node'], [file]]) {
    assert.throws(() => checkNative(expected, files, () => Buffer.from('modified')));
  }
});

test('reject a modified archive before writing it and refuse a reused cache', t => {
  const dir = mkdtempSync(join(tmpdir(), 'diya-build-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cache = join(dir, 'tools');
  assert.throws(() => seed(cache, 'linux-x64', () => Buffer.from('modified')), /digest/);
  assert.deepEqual(readdirSync(cache), []);
  assert.throws(() => seed(cache, 'linux-x64', assert.fail), { code: 'EEXIST' });
});

test('guard every CI install and isolate the release tool cache', () => {
  for (const workflow of ['ci', 'release']) {
    const yaml = readFileSync(`.github/workflows/${workflow}.yml`, 'utf8');
    const installs = yaml.split('      - run: node scripts/audit-signatures.mjs\n').slice(1);
    assert.ok(installs.length);
    for (const step of installs)
      assert.ok(step.startsWith('      - run: node scripts/build-inputs.mjs\n'));
    if (workflow === 'release') {
      assert.doesNotMatch(yaml, /apt-get/);
      assert.match(yaml, /ELECTRON_BUILDER_CACHE: .*runner.temp/);
    }
  }
});
