import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { build, devDependencies } = require('../package.json');
const version = devDependencies.electron;
const fromBuilder = createRequire(require.resolve('app-builder-lib'));
const { downloadArtifact } = fromBuilder('@electron/get');
const { buildElectronArtifactConfig } = fromBuilder('./util/electronGet.js');

test('Electron archives match the reviewed release and the locked npm package', () => {
  const published = require('../node_modules/electron/checksums.json');
  const expected = {};
  for (const platform of ['darwin', 'linux', 'win32']) {
    for (const arch of ['x64', 'arm64']) {
      const file = `electron-v${version}-${platform}-${arch}.zip`;
      assert.match(published[file], /^[a-f0-9]{64}$/);
      expected[file] = published[file];
    }
  }
  assert.deepEqual(build.electronDownload, { checksums: expected });
});

test('builder rejects a modified Electron archive without fetching checksums', async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'diya-electron-'));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const config = await buildElectronArtifactConfig({
    cacheDir,
    version,
    platformName: 'linux',
    arch: 'x64',
    artifactName: 'electron',
    electronDownload: build.electronDownload,
  });
  const requests = [];
  const downloader = {
    async download(url, file) {
      requests.push(url);
      await writeFile(file, 'modified archive');
    },
  };
  await assert.rejects(downloadArtifact({ ...config, downloader }), /did not match expected/);
  assert.equal(requests.length, 1);
});
