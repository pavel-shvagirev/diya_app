import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { checkAudit, checkDownload, checkRun, review, verifyReview } from './release-gate.mjs';
import { releaseMatrix } from './release-matrix.mjs';

const sha = 'a'.repeat(40);
const now = Date.UTC(2026, 0, 1);
const targets = releaseMatrix('push', 'refs/tags/v1').include;
const archives = targets.map(({ os, arch }, i) => ({
  id: i + 1,
  name: `installers-${os}-${arch}`,
  expired: false,
  digest: `sha256:${'b'.repeat(64)}`,
  workflow_run: { id: 12, head_sha: sha },
}));

test('review binds the five immutable archives, run, commit and deadline', () => {
  const approval = review(12, sha, archives, now);
  verifyReview(approval, sha, archives.toReversed(), now);
  for (const change of [
    a => a.pop(),
    a => a.push(a[0]),
    a => (a[0].expired = true),
    a => (a[0].name = a[1].name),
    a => (a[0].id = a[1].id),
    a => (a[0].id = 77),
    a => (a[0].workflow_run.id = 42),
    a => (a[0].digest = `sha256:${'c'.repeat(64)}`),
  ]) {
    const altered = structuredClone(archives);
    change(altered);
    assert.throws(() => verifyReview(approval, sha, altered, now));
  }
  assert.throws(() => verifyReview(approval, 'd'.repeat(40), archives, now));
  assert.throws(() => verifyReview(approval, sha, archives, now + 86400000));
  assert.throws(() => verifyReview('', sha, archives, now));
});

test('a successful workflow cannot substitute a PR, a fork or a skipped job', () => {
  const run = {
    path: '.github/workflows/codeql.yml',
    head_branch: 'main',
    head_sha: sha,
    repository: { id: 1 },
    head_repository: { id: 1 },
    status: 'completed',
    event: 'push',
    conclusion: 'success',
  };
  const jobs = ['CodeQL (javascript-typescript)', 'CodeQL (actions)'].map(name => ({
    name,
    conclusion: 'success',
  }));
  const check = (delta, list = jobs) => checkRun({ ...run, ...delta }, list, 'codeql', sha);
  check({});
  for (const delta of [
    { event: 'pull_request' },
    { head_repository: { id: 2 } },
    { head_sha: 'other' },
    { head_branch: 'other' },
    { conclusion: 'failure' },
    { path: '.github/workflows/ci.yml' },
  ])
    assert.throws(() => check(delta));
  assert.throws(() => check({}, jobs.slice(0, 1)));
  assert.throws(() => check({}, [jobs[0], { ...jobs[1], conclusion: 'skipped' }]));
  assert.throws(() => check({}, []));
  assert.throws(() => checkRun({ ...run, path: '.github/workflows/ci.yml' }, jobs, 'ci', sha));
});

test('audit exceptions require matching advisory, evidence and a short lifetime', () => {
  const item = { source: 123, name: 'fixture', severity: 'moderate', range: '<2' };
  const exception = { ...item, evidence: 'Reviewed fixture in test only', expires: '2026-01-03' };
  const check = (delta = {}, exceptions = [exception]) =>
    checkAudit(
      { auditReportVersion: 2, vulnerabilities: { fixture: { via: [{ ...item, ...delta }] } } },
      exceptions,
      now
    );
  check();
  assert.throws(() => check({}, []));
  assert.throws(() => check({ source: 456 }));
  assert.throws(() => check({ severity: 'high' }, [{ ...exception, severity: 'high' }]));
  for (const delta of [{ evidence: '' }, { expires: '2025-12-01' }, { expires: '2027-01-01' }])
    assert.throws(() => check({}, [{ ...exception, ...delta }]));
  assert.throws(() => checkAudit({}, [], now));
  assert.throws(() => checkAudit({ auditReportVersion: 2, vulnerabilities: [] }, [], now));
  assert.throws(() => check({}, [{ ...exception, expires: '2026-01-03T12:00' }]));
});

test('approval checks the downloaded bytes, not just archive names', async () => {
  const file = 'package.json';
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  await checkDownload(file, `sha256:${hash}`);
  await assert.rejects(checkDownload(file, archives[0].digest), /Archive digest/);
});

test('a partial build cannot pass as a complete candidate', () => {
  const run = {
    path: '.github/workflows/release.yml',
    head_branch: 'main',
    head_sha: sha,
    repository: { id: 1 },
    head_repository: { id: 1 },
    status: 'completed',
    event: 'workflow_dispatch',
    conclusion: 'success',
  };
  const jobs = ['Check release inputs', ...targets.map(t => `Build (${t.os}, ${t.arch})`)].map(
    name => ({ name, conclusion: 'success' })
  );
  checkRun(run, jobs, 'release', sha);
  assert.throws(() => checkRun(run, jobs.slice(1), 'release', sha));
  assert.throws(() => checkRun(run, jobs.slice(0, -1), 'release', sha));
});

test('only a reviewed tag can promote artifacts, never a partial dry run', () => {
  const yaml = readFileSync('.github/workflows/release.yml', 'utf8');
  assert.match(yaml, /node scripts\/release-gate.mjs --verify/);
  assert.match(yaml, /build:\n    if: github.event_name == 'workflow_dispatch'/);
  const publish = yaml.split('\n  publish:\n')[1];
  assert.match(publish, /needs: preflight/);
  assert.match(publish, /github.event_name == 'push' && startsWith\(github.ref, 'refs\/tags\/v'\)/);
  assert.match(publish, /artifact-ids: \$\{\{ needs.preflight.outputs.ids \}\}/);
  assert.match(publish, /digest-mismatch: error/);
  assert.match(publish, /draft: true/);
  assert.match(publish, /Reject an existing release[\s\S]*overwrite_files: false/);
  assert.doesNotMatch(publish, /actions\/checkout|npm |merge-multiple: true/);
});
