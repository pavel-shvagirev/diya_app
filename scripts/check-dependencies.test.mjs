import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { readManifest, check } from './check-dependencies.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const manifest = read('package.json');
const lock = read('package-lock.json');

test('replacing a path after inspection cannot change the manifest read', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'diya-input-'));
  const path = join(dir, 'input.json');
  const original = fs.lstatSync;
  t.after(() => {
    t.mock.restoreAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(path, '1');
  t.mock.method(fs, 'lstatSync', (file, options) => {
    const info = original(file, options);
    if (file === path) {
      fs.renameSync(path, join(dir, 'old.json'));
      fs.writeFileSync(path, '2');
    }
    return info;
  });
  assert.equal(readManifest(path), 1);
});

test('the repository passes before npm install', () => {
  const result = spawnSync(process.execPath, ['scripts/check-dependencies.mjs']);
  assert.equal(result.status, 0, result.stderr.toString());
});

test('CI installs without lifecycle scripts and checks the full dependency tree', () => {
  for (const workflow of ['ci', 'release']) {
    const yaml = readFileSync(`.github/workflows/${workflow}.yml`, 'utf8');
    const installs = yaml.match(/^ +npm ci .*$/gm) ?? [];
    assert.ok(installs.length > 0);
    const steps = yaml.split('      - name: Install dependencies').slice(1);
    assert.equal(steps.length, installs.length);
    for (const step of steps) {
      assert.match(step, /exit 1\n      - run: node scripts\/audit-signatures\.mjs\n/);
    }
    for (const line of installs) assert.match(line, /--ignore-scripts\b/);
    assert.match(yaml, /run: npm audit --include=dev --audit-level=high$/m);
    assert.match(yaml, /node --test scripts\/tar-compat.test.mjs/);
    assert.match(yaml, /node --test scripts\/electron-inputs.test.mjs/);
    for (const line of yaml.match(/^ +node-version: .*$/gm) ?? []) {
      assert.equal(line.trim(), `node-version: ${readFileSync('.nvmrc', 'utf8').trim()}`);
    }
  }
});

test('CodeQL init and analyze use one pinned revision and update together', () => {
  const workflow = readFileSync('.github/workflows/codeql.yml', 'utf8');
  const pins = [
    ...workflow.matchAll(/uses: github\/codeql-action\/(init|analyze)@([a-f0-9]{40})\b/g),
  ];
  assert.deepEqual(
    pins.map(match => match[1]),
    ['init', 'analyze']
  );
  assert.equal(pins[0][2], pins[1][2]);
  const updates = readFileSync('.github/dependabot.yml', 'utf8').split(
    'package-ecosystem: github-actions'
  )[1];
  assert.match(updates, /patterns: *\n +- ['"]github\/codeql-action\*['"]/);
});

test('only the reviewed optional TypeScript peer may use an alias', () => {
  const path = 'node_modules/@typescript-eslint/typescript-estree';
  const peer = '@typescript/native';
  const range = lock.packages[path].peerDependencies[peer];
  assert.ok(range.startsWith('npm:typescript@'));
  check(manifest, lock);
  for (const change of [
    p => (p.peerDependenciesMeta[peer].optional = false),
    p => (p.peerDependencies[peer] = 'npm:typescript@*'),
    p => (p.dependencies[peer] = range),
    p => (p.integrity = 'sha512-' + 'A'.repeat(86) + '=='),
    (_, packages) =>
      (packages[`node_modules/${peer}`] = {
        version: '1.0.0',
        resolved: 'https://registry.npmjs.org/@typescript/native/-/native-1.0.0.tgz',
        integrity: 'sha512-' + 'A'.repeat(86) + '==',
      }),
  ]) {
    const next = structuredClone(lock);
    change(next.packages[path], next.packages);
    assert.throws(() => check(manifest, next));
  }
});

test('all semver 7 copies use the reviewed fix for GHSA-rfgr-cjwv-66j6', () => {
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path.endsWith('/semver') || !pkg.version.startsWith('7.')) continue;
    assert.equal(pkg.version, '7.8.6', path);
  }
});

test('all packaging tools use the reviewed plist release', () => {
  const entries = Object.entries(lock.packages).filter(([path]) => path.endsWith('/plist'));
  assert.deepEqual(
    entries.map(([, pkg]) => pkg.version),
    ['5.2.2']
  );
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
  'stale nested minimatch': (_, p, l) => {
    l.packages['node_modules/app-builder-lib/node_modules/minimatch'] = {
      version: '10.2.6',
      resolved: 'https://registry.npmjs.org/minimatch/-/minimatch-10.2.6.tgz',
      integrity: p.integrity,
    };
  },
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
