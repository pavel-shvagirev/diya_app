import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  audit,
  checkProvenance,
  verify,
  verifyBundle,
  seedAttestations,
  npmModule,
} from './audit-signatures.mjs';

test('require provenance after upgrades, including scoped packages and nested copies', async () => {
  const packages = { 'node_modules/a/node_modules/@scope/tool': { version: '2.0.0' } };
  const policy = { required: ['@scope/tool'], exceptions: ['@scope/tool@1.0.0'] };
  const url = 'https://registry.npmjs.org/-/npm/v1/attestations/@scope%2ftool@2.0.0';
  const log = `npm http fetch GET 200 ${url} 20ms (cache miss)`;
  const read = async key => key === url;
  await checkProvenance(packages, policy, log, read);
  await assert.rejects(checkProvenance(packages, policy, '', read), /provenance/);
  await assert.rejects(
    checkProvenance(packages, policy, log, async () => false),
    /provenance/
  );
  await checkProvenance({ 'node_modules/@scope/tool': { version: '1.0.0' } }, policy, '', read);
});

const success = { status: 0, stdout: JSON.stringify({ invalid: [], missing: [] }) };
const fetchError = { status: 1, stdout: JSON.stringify({ error: { code: 'FETCH_ERROR' } }) };

test('finish TUF verification in each audit cache before npm starts parallel checks', async t => {
  const ready = [];
  t.mock.method(npmModule('@sigstore/tuf'), 'getTrustedRoot', async options => {
    await Promise.resolve();
    ready.push(options);
  });
  const caches = new Set();
  const run = (command, args, { env }) => {
    assert.equal(command, 'npm');
    assert.deepEqual(args.slice(0, 2), ['audit', 'signatures']);
    const cache = env.npm_config_cache;
    assert.deepEqual(ready.shift(), { cachePath: join(cache, '_tuf') });
    caches.add(cache);
    return fetchError;
  };
  for (const attempt of [0, 1, 2]) await audit(attempt, run);
  assert.equal(caches.size, 3);
});

test('a failed TUF refresh stops before npm and does not print the response', async t => {
  t.mock.method(npmModule('@sigstore/tuf'), 'getTrustedRoot', async () => {
    throw new Error('private response');
  });
  await assert.rejects(
    verify(n => audit(n, assert.fail), assert.fail),
    {
      message: 'Sigstore trusted root verification failed',
    }
  );
});

test('report truncated JSON without retrying an invalid attestation', async () => {
  const invalid = [
    {
      name: 'example',
      version: '1.2.3',
      code: 'EATTESTATIONVERIFY',
      predicateType: 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1',
      message: 'example@1.2.3 failed to verify attestation: Unexpected end of JSON input',
    },
  ];
  await assert.rejects(
    verify(() => ({ status: 1, stdout: JSON.stringify({ invalid, missing: [] }) }), assert.fail),
    /EATTESTATIONVERIFY \(publish\) \[incomplete JSON\]$/
  );
});

test('retry the full signature audit after a registry fetch error', async () => {
  const responses = [fetchError, success];
  const delays = [];
  await verify(
    () => responses.shift(),
    ms => delays.push(ms)
  );
  assert.deepEqual(delays, [20000]);
  assert.equal(responses.length, 0);
});

const missingKey = {
  status: 1,
  stdout: JSON.stringify({
    error: { code: 'EMISSINGSIGNATUREKEY', summary: 'example@1.2.3 has attestations' },
  }),
};

test('a fresh retry cache serves all pinned responses offline, never another version', async t => {
  const cache = mkdtempSync(join(tmpdir(), 'diya-attest-'));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  await seedAttestations(cache);
  const fetch = npmModule('make-fetch-happen');
  const get = id =>
    fetch(`https://registry.npmjs.org/-/npm/v1/attestations/${id}`, {
      cachePath: join(cache, '_cacache'),
      cache: 'only-if-cached',
    });
  for (const id of ['pkijs@3.4.3', 'semver@5.7.3', 'electron-publish@26.18.0']) {
    const response = await get(id);
    verifyBundle(id, await response.buffer());
  }
  await assert.rejects(get('pkijs@3.4.4'), { code: 'ENOTCACHED' });
  assert.throws(() => verifyBundle('pkijs@3.4.3', Buffer.from('OK')), /digest/);
  assert.throws(() => verifyBundle('unknown@1.0.0', Buffer.from('OK')), /digest/);
});

test('a missing key requires a new successful verification', async () => {
  const attempts = [];
  await verify(
    attempt => {
      attempts.push(attempt);
      return attempt ? success : missingKey;
    },
    () => {}
  );
  assert.deepEqual(attempts, [0, 1]);
});

test('two missing key responses still allow a final full audit', async () => {
  const responses = [missingKey, missingKey, success];
  const delays = [];
  await verify(
    () => responses.shift(),
    ms => delays.push(ms)
  );
  assert.deepEqual(delays, [20000, 40000]);
  assert.equal(responses.length, 0);
});

test('persistent missing keys block the build and identify the affected package', async () => {
  const delays = [];
  await assert.rejects(
    verify(
      () => missingKey,
      ms => delays.push(ms)
    ),
    /EMISSINGSIGNATUREKEY \(example@1\.2\.3\) \[attestation\]/
  );
  assert.deepEqual(delays, [20000, 40000]);
});

test('identify a registry key lookup without exposing npm response data', async () => {
  const error = {
    code: 'EMISSINGSIGNATUREKEY',
    summary: 'example@1.2.3 has a registry signature with keyid: fixture',
  };
  await assert.rejects(
    verify(
      () => ({ status: 1, stdout: JSON.stringify({ error }) }),
      () => {}
    ),
    { message: 'npm audit signatures failed: EMISSINGSIGNATUREKEY (example@1.2.3) [registry]' }
  );
});

test('a persistent registry error blocks the build', async () => {
  const delays = [];
  await assert.rejects(
    verify(
      () => fetchError,
      ms => delays.push(ms)
    ),
    /FETCH_ERROR/
  );
  assert.deepEqual(delays, [20000, 40000]);
});

test('report only package IDs and verification categories and never retry invalid results', async () => {
  const invalid = [
    {
      name: '@scope/tool',
      version: '1.2.3',
      code: 'EATTESTATIONVERIFY',
      predicateType: 'https://slsa.dev/provenance/v1',
      message: 'private details',
    },
    { name: 'other', version: '2.0.0', code: 'EINTEGRITYSIGNATURE', signature: 'private' },
    { name: 'bad\n::error::', version: '1.0.0', code: 'private' },
  ];
  const missing = [{ name: 'absent', version: '3.0.0', resolved: 'private' }];
  await assert.rejects(
    verify(() => ({ status: 1, stdout: JSON.stringify({ invalid, missing }) }), assert.fail),
    {
      message:
        'npm audit signatures failed: 3 invalid, 1 missing; ' +
        '@scope/tool@1.2.3 EATTESTATIONVERIFY (SLSA); other@2.0.0 EINTEGRITYSIGNATURE; ' +
        'unknown invalid; absent@3.0.0 missing',
    }
  );
});

test('never retry or accept invalid, missing, malformed or failed verification', async () => {
  for (const result of [
    { status: 1, stdout: JSON.stringify({ error: { code: 'EINTEGRITYSIGNATURE' } }) },
    { status: 1, stdout: JSON.stringify({ error: { code: 'EATTESTATIONVERIFY' } }) },
    { status: 1, stdout: JSON.stringify({ error: { code: 'EEXPIREDSIGNATUREKEY' } }) },
    { status: 1, stdout: JSON.stringify({ invalid: [{}], missing: [] }) },
    { status: 0, stdout: JSON.stringify({ invalid: [], missing: [{}] }) },
    { status: 0, stdout: 'OK' },
    { status: 0, stdout: '{}' },
    { status: 1, stdout: success.stdout },
  ]) {
    let calls = 0;
    await assert.rejects(
      verify(() => {
        calls++;
        return result;
      }, assert.fail)
    );
    assert.equal(calls, 1);
  }
});
