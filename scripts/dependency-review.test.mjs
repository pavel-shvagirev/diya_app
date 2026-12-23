import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { review } from './dependency-review.mjs';

const added = { change_type: 'added', ecosystem: 'npm', license: 'MIT', vulnerabilities: [] };
test('review new risks, not removed packages', () => {
  review([added]);
  for (const severity of ['high', 'critical', 'unknown']) {
    const item = { ...added, vulnerabilities: [{ severity }] };
    assert.throws(() => review([item]), /advisory/);
    review([{ ...item, change_type: 'removed' }]);
  }
  for (const license of [null, 'GPL-3.0-only', 'MIT AND AGPL-3.0-only'])
    assert.throws(() => review([{ ...added, license }]), /license/);
});
test('Dependabot holds routine updates, not security updates', () => {
  const y = readFileSync('.github/dependabot.yml', 'utf8');
  assert.match(y, /cooldown:\n      default-days: 7\n      semver-major-days: 14/);
  assert.equal(y.match(/default-days: 7/g)?.length, 2);
});
