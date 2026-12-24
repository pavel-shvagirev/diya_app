// Compare two clean builds on the same platform. Never modify signed files.
import { ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function digest(path) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, 'r');
  try {
    let size;
    while ((size = readSync(fd, buffer))) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function snapshot(root) {
  const payload = new Map();
  const installers = new Map();
  const names = readdirSync(root);
  const builds = names.filter(n => n.endsWith('-unpacked') || /^mac(?:-\w+)?$/.test(n));
  const boms = names.filter(n => n.endsWith('.cdx.json'));
  ok(builds.length === 1 && boms.length === 1, 'Expected one build and one SBOM');
  const parts = builds[0].startsWith('mac')
    ? [builds[0], 'Diya.app', 'Contents', 'Resources']
    : [builds[0], 'resources'];
  let resources = root;
  for (const part of parts) {
    resources = join(resources, part);
    ok(lstatSync(resources).isDirectory(), 'Expected a real directory');
  }
  function visit(dir, prefix) {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      const key = prefix + name;
      if (stat.isDirectory()) visit(path, key + '/');
      else {
        ok(stat.isFile(), 'Unexpected resource type');
        payload.set(key, digest(path));
      }
    }
  }
  visit(resources, 'resources/');
  ok(payload.has('resources/app.asar'), 'Missing ASAR');
  ok(
    [...payload.keys()].some(k => k.endsWith('.node')),
    'Missing native modules'
  );
  for (const name of names.sort()) {
    const bom = name === boms[0];
    if (!bom && !/\.(dmg|zip|exe|AppImage|deb|rpm)$/.test(name)) continue;
    const path = join(root, name);
    ok(lstatSync(path).isFile(), 'Expected a regular output file');
    (bom ? payload : installers).set(name, digest(path));
  }
  ok(installers.size, 'Missing installers');
  return { payload, installers };
}

export function compare(first, second) {
  ok(realpathSync(first) !== realpathSync(second), 'Use separate builds');
  const a = snapshot(first);
  const b = snapshot(second);
  const differentInstallers = [];
  for (const kind of ['payload', 'installers']) {
    for (const name of new Set([...a[kind].keys(), ...b[kind].keys()])) {
      ok(a[kind].has(name) && b[kind].has(name), `Mismatch in ${kind}: ${name}`);
      if (a[kind].get(name) === b[kind].get(name)) continue;
      ok(kind === 'installers', `Mismatch in ${kind}: ${name}`);
      differentInstallers.push(name);
    }
  }
  return { files: a.payload.size, differentInstallers };
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = compare(process.argv[2], process.argv[3]);
  console.log(`Identical resources and SBOM: ${result.files} files`);
  if (result.differentInstallers.length) {
    console.log('Installer bytes differ:', result.differentInstallers);
    console.log('Inspect the containers before claiming reproducible installers.');
  } else console.log('Installer bytes match');
}
