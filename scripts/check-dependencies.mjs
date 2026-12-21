// Run directly with Node, before npm reads project configuration or installs anything.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Changes to these entries require a separate policy review before the dependency update.
const hooks = {
  'node_modules/electron-winstaller@5.4.0':
    'sha512-bO3y10YikuUwUuDUQRM4KfwNkKhnpVO7IPdbsrejwN9/AABJzzTQ4GeHwyzNSrVO+tEH3/Np255a3sVZpZDjvg==',
  'node_modules/esbuild@0.28.2':
    'sha512-HKVLS8dvII+xoKW9kmqxbRKrnWEXfJJr/FZhhJmiqIB0e053QNYFqOBouTMO/k5sID4MvCiUCvv8b9M4h32wIA==',
  'node_modules/fsevents@2.3.3':
    'sha512-5xoDfX+fL7faATnagmWPpbFtwh/R77WmMMqqHGS65C3vvB0YHrgF+B1YmZ3441tMj5n63k0212XNoJwzlhffQw==',
};
const lifecycle = /^(preinstall|install|postinstall|prepublish|preprepare|prepare|postprepare)$/;
const groups = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

export function check(manifest, lock) {
  const scripts = Object.entries(manifest.scripts).filter(([name]) => lifecycle.test(name));
  deepStrictEqual(scripts, [['prepare', 'husky']], 'Review install scripts');
  ok(manifest.private === true, 'Do not publish this app to npm');
  // Remove the overrides when builder supports tar 8 and rebuild supports node-gyp 13.
  deepStrictEqual(
    manifest.overrides,
    {
      re2js: '^2.8.7',
      katex: '^0.18.2',
      'app-builder-lib@26.18.0': { tar: '8.1.9' },
      '@electron/rebuild@4.2.1': { 'node-gyp': '13.2.0' },
    },
    'Review overrides'
  );
  ok(!manifest.workspaces && !manifest.peerDependencies && !manifest.optionalDependencies);
  ok(lock.lockfileVersion === 3, 'Expected package-lock v3');
  const root = lock.packages[''];
  for (const key of ['name', 'version', ...groups]) {
    deepStrictEqual(root[key], manifest[key], `Lock mismatch: ${key}`);
  }
  const direct = { ...root.dependencies, ...root.devDependencies };
  for (const [name, version] of Object.entries(direct)) {
    ok(lock.packages[`node_modules/${name}`]?.version === version, 'Pin direct dependencies');
  }
  for (const [path, pkg] of Object.entries(lock.packages)) {
    for (const group of groups) {
      for (const range of Object.values(pkg[group] ?? {})) {
        ok(typeof range === 'string' && /^[\w ~^<>=*|.+-]+$/.test(range), 'Non-registry spec');
      }
    }
    if (!path) continue;
    const names = path.split(/(?:^|\/)node_modules\//);
    ok(names.shift() === '' && names.length > 0, 'Invalid package path');
    for (const part of names) {
      ok(/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(part), 'Invalid package name');
    }
    const name = names.at(-1);
    ok(
      !pkg.link && /^[0-9]+\.[0-9]+\.[0-9]+[\w.+-]*$/.test(pkg.version),
      'Invalid version or link'
    );
    const file = `${name.split('/').at(-1)}-${pkg.version}.tgz`;
    ok(pkg.resolved === `https://registry.npmjs.org/${name}/-/${file}`, 'Unexpected tarball URL');
    ok(/^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity), 'Expected SHA-512 integrity');
    const approved = hooks[`${path}@${pkg.version}`];
    if (pkg.hasInstallScript || approved) {
      ok(pkg.hasInstallScript === true && approved === pkg.integrity, 'Review install script');
    }
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = path => {
    ok(lstatSync(path).isFile(), `Expected a regular file: ${path}`);
    return JSON.parse(readFileSync(path, 'utf8'));
  };
  for (const path of ['npm-shrinkwrap.json', '.npmrc']) {
    ok(!existsSync(path), `Unexpected npm configuration: ${path}`);
  }
  check(read('package.json'), read('package-lock.json'));
}
