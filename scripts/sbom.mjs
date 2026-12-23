import { deepStrictEqual, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNative } from './build-inputs.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');
const file = (name, bytes) => ({
  type: 'file',
  name,
  hashes: [{ alg: 'SHA-256', content: digest(bytes) }],
});
// Only compare normalized copies: macOS replaces the original Mach-O signature.
// The SBOM always records the bytes actually shipped.
function signedPins(archive, pins) {
  const result = { ...pins };
  const dir = mkdtempSync(join(tmpdir(), 'diya-verify-'));
  try {
    const copy = join(dir, 'native.node');
    const normalize = bytes => {
      writeFileSync(copy, bytes);
      execFileSync('/usr/bin/codesign', ['--remove-signature', copy]);
      execFileSync('/usr/bin/codesign', [
        '-f',
        '-s',
        '-',
        '--identifier',
        'diya.verify',
        '--timestamp=none',
        copy,
      ]);
      return digest(readFileSync(copy));
    };
    for (const n of Object.keys(pins).filter(n => n.startsWith('darwin-'))) {
      const path = join('node_modules', 'better-sqlite3', 'prebuilds', n);
      const original = readFileSync(path);
      ok(digest(original) === pins[n]);
      const target = join(archive + '.unpacked', path);
      execFileSync('/usr/bin/codesign', ['--verify', target]);
      const packaged = readFileSync(target);
      ok(normalize(original) === normalize(packaged), 'Unexpected signed SQLite payload');
      result[n] = digest(packaged);
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Keep SBOM names portable. ASAR splits lookup paths on the host separator.
export function archiveReader(archive, extractFile, separator = sep) {
  return p => extractFile(archive, p.replaceAll('/', separator));
}

export function inventory(paths, read, versions, pins, fonts) {
  const modules = paths.filter(p => p.startsWith('node_modules/') && p.endsWith('/package.json'));
  deepStrictEqual(
    modules.sort(),
    Object.keys(versions)
      .map(n => `node_modules/${n}/package.json`)
      .sort()
  );
  for (const path of modules) {
    const { name, version } = JSON.parse(read(path));
    ok(
      path === `node_modules/${name}/package.json` && version === versions[name],
      'Unexpected packaged module'
    );
  }
  const native = paths.filter(p => p.endsWith('.node'));
  const byName = new Map(native.map(p => [basename(p), p]));
  checkNative(
    pins,
    native.map(p => basename(p)),
    n => read(byName.get(n))
  );
  const faces = paths.filter(p => p.endsWith('.woff2'));
  deepStrictEqual(faces.map(p => digest(read(p))).sort(), Object.values(fonts).map(digest).sort());
  return [...native, ...faces].sort().map(p => file(p, read(p)));
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [resources, output] = process.argv.slice(2);
  const archive = join(resources, 'app.asar');
  const require = createRequire(import.meta.url);
  const { listPackage, extractFile } = createRequire(require.resolve('app-builder-lib'))(
    '@electron/asar'
  );
  const paths = listPackage(archive).map(p => p.replaceAll('\\', '/').replace(/^\//, ''));
  const read = archiveReader(archive, extractFile);
  const { packages } = JSON.parse(readFileSync('package-lock.json'));
  const { name, version } = JSON.parse(read('package.json'));
  ok(name === packages[''].name && version === packages[''].version);
  const modules = ['better-sqlite3', 'node-addon-api', 'chokidar', 'readdirp', 'undici'];
  const frontend = ['react', 'react-dom', 'scheduler', 'zustand'];
  const pkg = n => packages[`node_modules/${n}`];
  const versions = Object.fromEntries(modules.map(n => [n, pkg(n).version]));
  const fonts = ['Bold', 'Regular'].map(face =>
    readFileSync(`src/renderer/fonts/JetBrainsMono-${face}.woff2`)
  );
  const pins = require('./build-inputs.json').sqlite;
  const components = inventory(
    paths,
    read,
    versions,
    basename(resources) === 'Resources' && process.platform === 'darwin'
      ? signedPins(archive, pins)
      : pins,
    fonts
  );
  for (const n of [...modules, ...frontend, 'electron']) {
    const entry = pkg(n);
    ok(JSON.parse(readFileSync(`node_modules/${n}/package.json`)).version === entry.version);
    const source = modules.includes(n)
      ? 'asar'
      : n === 'electron'
        ? 'runtime-input'
        : 'renderer-input';
    components.push({
      type: n === 'electron' ? 'framework' : 'library',
      name: n,
      version: entry.version,
      purl: `pkg:npm/${n}@${entry.version}`,
      licenses: [{ license: { id: entry.license } }],
      properties: [{ name: 'diya:source', value: source }],
    });
  }
  const chunks = paths.filter(p => p.startsWith('dist/renderer/') && p.endsWith('.js'));
  ok(chunks.length, 'Missing renderer');
  components.push(
    ...chunks.sort().map(p => file(p, read(p))),
    file('app.asar', readFileSync(archive))
  );
  const bom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: { component: { type: 'application', name, version } },
    components,
  };
  writeFileSync(output, JSON.stringify(bom, null, 2) + '\n', { flag: 'wx' });
}
