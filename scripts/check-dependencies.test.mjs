import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { check } from './check-dependencies.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const manifest = read('package.json');
const lock = read('package-lock.json');

test('the repository passes before npm install', () => {
  const result = spawnSync(process.execPath, ['scripts/check-dependencies.mjs']);
  assert.equal(result.status, 0, result.stderr.toString());
});

test('CI installs without lifecycle scripts and checks the full dependency tree', () => {
  for (const workflow of ['ci', 'release']) {
    const yaml = readFileSync(`.github/workflows/${workflow}.yml`, 'utf8');
    const installs = yaml.match(/^ +npm ci .*$/gm) ?? [];
    assert.ok(installs.length > 0);
    for (const line of installs) assert.match(line, /--ignore-scripts\b/);
    assert.match(yaml, /run: npm audit --include=dev --audit-level=high$/m);
    assert.match(yaml, /node --test scripts\/tar-compat.test.mjs/);
    for (const line of yaml.match(/^ +node-version: .*$/gm) ?? []) {
      assert.equal(line.trim(), `node-version: ${readFileSync('.nvmrc', 'utf8').trim()}`);
    }
  }
});

test('unused hook approvals do not prevent removing a package', () => {
  const next = structuredClone(lock);
  delete next.packages['node_modules/fsevents'];
  check(manifest, next);
});

for (const [label, change] of Object.entries({
  'publishable project': m => delete m.private,
  'manifest drift': m => delete m.dependencies.undici,
  'override change': m => (m.overrides.extra = '1.0.0'),
  'root lifecycle hook': m => (m.scripts.postinstall = 'unexpected'),
  'alternate registry': (_, p) => (p.resolved = 'https://example.invalid/pkg.tgz'),
  'weak integrity': (_, p) => (p.integrity = 'sha1-invalid'),
  'new install hook': (_, p) => (p.hasInstallScript = true),
  'hidden install hook': (_, p, l) => delete l.packages['node_modules/esbuild'].hasInstallScript,
  'local link': (_, p) => (p.link = true),
  'git dependency': (_, p) => (p.dependencies = { extra: 'github:example/pkg' }),
  'local dependency': (_, p) => (p.optionalDependencies = { extra: 'file:../extra' }),
})) {
  test(`rejects ${label}`, () => {
    const [m, l] = structuredClone([manifest, lock]);
    change(m, l.packages['node_modules/vite'], l);
    assert.throws(() => check(m, l));
  });
}
