// No project dependencies: check native code before tests or packaging can load it.
import { deepEqual, ok } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pins = JSON.parse(readFileSync(new URL('./build-inputs.json', import.meta.url), 'utf8'));
const origin = 'https://github.com/electron-userland/electron-builder-binaries/releases/download/';

export function checkTool(bytes, expected) {
  ok(createHash('sha256').update(bytes).digest('hex') === expected, 'Unexpected binary digest');
}

export function checkNative(expected, files, read) {
  deepEqual([...files].sort(), Object.keys(expected).sort());
  for (const file of files) checkTool(read(file), expected[file]);
}

// app-builder-lib checks <cache>/<release>/<filename> before downloading or extracting.
// Do not accept an existing directory: extracted files would bypass archive verification.
export function seed(cache, target, download) {
  const tools = pins.targets[target];
  ok(cache && tools?.length, 'Expected a fresh cache and a supported release target');
  mkdirSync(cache);
  for (const key of tools) {
    ok(/^[\w@.-]+\/[\w.-]+$/.test(key) && !key.includes('..') && pins.tools[key]);
    const bytes = download(origin + key);
    checkTool(bytes, pins.tools[key]);
    mkdirSync(join(cache, key.split('/')[0]), { recursive: true });
    writeFileSync(join(cache, key), bytes, { flag: 'wx' });
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = 'node_modules/better-sqlite3/prebuilds';
  checkNative(pins.sqlite, readdirSync(dir), file => readFileSync(join(dir, file)));
  if (process.argv[2] === '--seed') {
    seed(process.env.ELECTRON_BUILDER_CACHE, `${process.platform}-${process.arch}`, url =>
      execFileSync(
        process.platform === 'win32' ? 'curl.exe' : 'curl',
        [
          '-q',
          '-fsSL',
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--retry',
          '3',
          '--max-time',
          '180',
          url,
        ],
        { maxBuffer: 128 * 1024 * 1024 }
      )
    );
  }
}
