import assert from 'node:assert/strict';
import { test } from 'node:test';

import { verify } from './audit-signatures.mjs';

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
