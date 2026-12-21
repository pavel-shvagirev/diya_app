import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkProvenance, verify, verifyBundle } from './audit-signatures.mjs';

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

test('only refresh pinned attestation responses on a fresh retry', async () => {
  const retries = [];
  const failures = ['pkijs@3.4.3', 'semver@5.7.3'];
  await verify(
    (attempt, ids) => {
      retries.push([...ids]);
      if (attempt === 2) return success;
      return {
        ...missingKey,
        stdout: missingKey.stdout.replace('example@1.2.3', failures[attempt]),
      };
    },
    () => {}
  );
  assert.deepEqual(retries, [[], ['pkijs@3.4.3'], failures]);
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
