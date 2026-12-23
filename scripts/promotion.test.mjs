import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkTag } from './release-gate.mjs';

test('GitHub must verify the annotated tag for this exact version and commit', () => {
  const sha = 'a'.repeat(40);
  const tag = {
    tag: 'v1.2.3',
    object: { type: 'commit', sha },
    verification: { verified: true, reason: 'valid' },
  };
  checkTag(tag, 'v1.2.3', '1.2.3', sha);
  for (const item of [
    { verification: null },
    { verification: { verified: false, reason: 'unsigned' } },
    { object: { type: 'tag', sha } },
    { object: { type: 'commit', sha: 'b'.repeat(40) } },
    { tag: 'v1.2.4' },
  ])
    assert.throws(() => checkTag({ ...tag, ...item }, 'v1.2.3', '1.2.3', sha));
  assert.throws(() => checkTag(tag, 'v1.2.3', '1.2.4', sha));
  for (const version of ['01.2.3', '1.2', '1.2.3-rc', '1.2.3+build'])
    assert.throws(() => checkTag({ ...tag, tag: 'v' + version }, 'v' + version, version, sha));
});

test('read the draft back by ID and compare all assets', () => {
  const step = readFileSync('.github/workflows/release.yml', 'utf8').split(
    '      - name: Verify draft assets'
  )[1];
  const query = step.split('jq -er --arg tag "$GITHUB_REF_NAME" \'')[1].split("' draft.json")[0];
  const draft = {
    draft: true,
    tag_name: 'v1.2.3',
    assets: [{ name: 'a', digest: 'sha256:abc', state: 'uploaded' }],
  };
  const run = d =>
    execFileSync('jq', ['-er', '--arg', 'tag', draft.tag_name, query], {
      input: JSON.stringify(d),
      encoding: 'utf8',
    });
  assert.equal(run(draft).trim(), 'sha256:abc  a');
  for (const change of [
    { draft: false },
    { tag_name: 'v2' },
    { assets: [{ ...draft.assets[0], state: 'new' }] },
  ])
    assert.throws(() => run({ ...draft, ...change }));
});
