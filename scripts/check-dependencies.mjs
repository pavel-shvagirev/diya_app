// Run directly with Node, before npm reads project configuration or installs anything.
import { deepStrictEqual, ok } from 'node:assert/strict';
import fs, { constants, existsSync } from 'node:fs';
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
  // Remove overrides as packaging tools adopt the fixed versions upstream.
  deepStrictEqual(
    manifest.overrides,
    {
      re2js: '^2.8.7',
      katex: '^0.18.2',
      'minimatch@^9.0.3': '11.0.19',
      'minimatch@^10.2.5': '11.0.19',
      'app-builder-lib@26.18.0': { tar: '8.1.9', plist: '5.2.2', 'semver@~7.7.3': '7.8.6' },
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
    ok(!path.endsWith('node_modules/@typescript/native'), 'Unexpected native TypeScript package');
    if (path.endsWith('/minimatch')) {
      ok(['3.1.5', '5.1.9', '11.0.19'].includes(pkg.version), 'Review minimatch version');
    }
    for (const group of groups) {
      for (const [name, range] of Object.entries(pkg[group] ?? {})) {
        // This peer is metadata only. Never install an alias or allow it on another package.
        if (
          path === 'node_modules/@typescript-eslint/typescript-estree' &&
          pkg.version === '8.76.0' &&
          group === 'peerDependencies' &&
          name === '@typescript/native' &&
          pkg.peerDependenciesMeta?.[name]?.optional === true &&
          range === 'npm:typescript@>=7.1.0-dev.20261009.1 || >=7.1.0-beta <7.1.0-dev' &&
          pkg.integrity ===
            'sha512-EMNEt7arO9LBf2STCerEOuEmw8MPdIt3LDBAbvPM3w4vSrJomCto6p2kZ4QGUvPH8dEV86FyHLeZ5hEJ3Yoj7g=='
        )
          continue;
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

export function readManifest(path) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = fs.openSync(path, flags);
  try {
    // Windows lacks O_NOFOLLOW. Match the directory entry to the open file on all hosts.
    const file = fs.fstatSync(fd, { bigint: true });
    const entry = fs.lstatSync(path, { bigint: true });
    ok(file.isFile() && entry.isFile() && file.dev === entry.dev && file.ino === entry.ino);
    return JSON.parse(fs.readFileSync(fd, 'utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const path of ['npm-shrinkwrap.json', '.npmrc']) {
    ok(!existsSync(path), `Unexpected npm configuration: ${path}`);
  }
  check(readManifest('package.json'), readManifest('package-lock.json'));
}
