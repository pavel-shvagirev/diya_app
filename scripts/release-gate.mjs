// Read-only. The maintainer reviews locally; the tag job rechecks the approved artifacts.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { releaseMatrix } from './release-matrix.mjs';

const day = 86400000;
const targets = releaseMatrix('push', 'refs/tags/v1').include;
const required = {
  ci: [
    'Dependency inputs',
    'Dependency audit (production)',
    'End-to-end (ubuntu-latest)',
    'Check (ubuntu-latest)',
    'Check (windows-latest)',
    'Check (macos-latest)',
  ],
  codeql: ['CodeQL (javascript-typescript)', 'CodeQL (actions)'],
  release: ['Check release inputs', ...targets.map(t => `Build (${t.os}, ${t.arch})`)],
};

export function checkRun(run, jobs, workflow, sha) {
  ok(
    run.path === `.github/workflows/${workflow}.yml` && run.head_sha === sha,
    'Wrong workflow or commit'
  );
  ok(run.head_repository?.id && run.head_repository.id === run.repository.id, 'Foreign run');
  ok(
    run.head_branch === 'main' &&
      run.event === (workflow === 'release' ? 'workflow_dispatch' : 'push'),
    'Wrong branch or trigger'
  );
  ok(run.status === 'completed' && run.conclusion === 'success', `${workflow} has not passed`);
  for (const name of required[workflow]) {
    const matches = jobs.filter(j => j.name === name);
    ok(matches.length === 1 && matches[0].conclusion === 'success', `Missing successful ${name}`);
  }
}

export async function checkDownload(path, digest) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  ok(`sha256:${hash.digest('hex')}` === digest, 'Archive digest mismatch');
}

export function review(id, sha, archives, time) {
  ok(Number.isSafeInteger(id) && id > 0 && /^[a-f0-9]{40}$/.test(sha), 'Invalid release candidate');
  const expected = targets.map(t => `installers-${t.os}-${t.arch}`);
  deepStrictEqual(archives.map(a => a.name).sort(), expected.sort(), 'Expected all five archives');
  ok(new Set(archives.map(a => a.id)).size === targets.length, 'Duplicate artifact ID');
  const inputs = archives.map(a => {
    ok(
      a.workflow_run.id === id && a.workflow_run.head_sha === sha && a.expired === false,
      'Stale archive'
    );
    ok(
      Number.isSafeInteger(a.id) && a.id > 0 && /^sha256:[a-f0-9]{64}$/.test(a.digest),
      'Invalid archive'
    );
    return [a.name, a.id, a.digest];
  });
  const digest = createHash('sha256').update(JSON.stringify(inputs.sort())).digest('hex');
  return `${id}:${time}:${sha}:${digest}`;
}

export function verifyReview(value, sha, archives, now) {
  const [id, time] = value.split(':').map(Number);
  ok(
    Number.isSafeInteger(time) && time <= now && now < time + day,
    'Missing or expired release review'
  );
  ok(value === review(id, sha, archives, time), 'Release inputs changed');
}

// Only direct advisories can be accepted; npm also lists their transitive parents.
export function checkAudit(report, exceptions, now) {
  ok(
    report.auditReportVersion === 2 &&
      !report.error &&
      report.vulnerabilities &&
      typeof report.vulnerabilities === 'object' &&
      !Array.isArray(report.vulnerabilities) &&
      Array.isArray(exceptions),
    'Invalid npm audit'
  );
  const pending = new Map();
  for (const finding of Object.values(report.vulnerabilities)) {
    for (const issue of finding.via) {
      if (typeof issue === 'string') {
        ok(Object.hasOwn(report.vulnerabilities, issue), 'Incomplete audit chain');
        continue;
      }
      ok(
        Number.isSafeInteger(issue.source) && ['low', 'moderate'].includes(issue.severity),
        'Blocked advisory'
      );
      pending.set(issue.source, issue);
    }
  }
  ok(pending.size || !Object.keys(report.vulnerabilities).length, 'Missing advisory details');
  for (const entry of exceptions) {
    const issue = pending.get(entry.source);
    ok(issue && ['name', 'range', 'severity'].every(k => issue[k] === entry[k]), 'Stale exception');
    const until = Date.parse(`${entry.expires}T00:00:00Z`);
    ok(
      until > now &&
        until <= now + 14 * day &&
        new Date(until).toISOString().slice(0, 10) === entry.expires &&
        entry.evidence.trim(),
      'Review exception evidence and expiry'
    );
    pending.delete(entry.source);
  }
  ok(!pending.size, `Unreviewed npm advisories: ${[...pending.keys()].join(', ')}`);
}

const exec = (command, ...args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim();
const api = (path, ...args) =>
  JSON.parse(exec('gh', 'api', `repos/{owner}/{repo}/${path}`, ...args));

export function checkTag(tag, name, version, sha) {
  ok(
    /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(name) && name === `v${version}`,
    'Expected a stable version tag'
  );
  ok(
    tag.tag === name && tag.object.type === 'commit' && tag.object.sha === sha,
    'Wrong tag target'
  );
  ok(
    tag.verification?.verified === true && tag.verification.reason === 'valid',
    'GitHub did not verify the tag signature'
  );
}

function checkCandidate(sha, id) {
  ok(Number.isSafeInteger(id) && id > 0, 'Expected a full Release run ID');
  const main = api('commits/main');
  ok(
    main.sha === sha && main.commit.verification.verified === true,
    'Use the verified main commit'
  );
  for (const workflow of ['ci', 'codeql', 'release']) {
    const query = `actions/workflows/${workflow}.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`;
    const run = workflow === 'release' ? api(`actions/runs/${id}`) : api(query).workflow_runs[0];
    ok(run && Number.isSafeInteger(run.id), `Missing ${workflow} run`);
    const jobs = api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    checkRun(run, jobs.jobs, workflow, sha);
    console.log(`${workflow}: ${run.id} attempt ${run.run_attempt}`);
  }
  const result = api(`actions/runs/${id}/artifacts?per_page=100`);
  ok(result.total_count === result.artifacts.length, 'Incomplete archive list');
  return result.artifacts;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GITHUB_SHA, GITHUB_OUTPUT, RELEASE_REVIEW = '' } = process.env;
  const verify = process.argv[2] === '--verify';
  const sha = exec('git', 'rev-parse', 'HEAD');
  const id = Number(verify ? RELEASE_REVIEW.split(':')[0] : process.argv[2]);
  if (verify) {
    ok(sha === GITHUB_SHA, 'Unexpected checkout');
    const name = process.env.GITHUB_REF_NAME;
    const { object } = api(`git/ref/tags/${encodeURIComponent(name)}`);
    ok(object.type === 'tag', 'Use a signed annotated tag');
    checkTag(
      api(`git/tags/${object.sha}`),
      name,
      JSON.parse(readFileSync('package.json', 'utf8')).version,
      sha
    );
  } else {
    ok(!exec('git', 'status', '--porcelain'), 'Review a clean checkout');
    // These endpoints require maintainer access. Never put a personal token in Actions.
    for (const service of ['dependabot', 'code-scanning', 'secret-scanning']) {
      ok(
        api(`${service}/alerts?state=open&per_page=1`, '--jq', 'length') === 0,
        `Review ${service} alerts`
      );
    }
  }
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const report = verify
    ? read(process.argv[3])
    : JSON.parse(exec('npm', 'audit', '--include=dev', '--audit-level=high', '--json'));
  checkAudit(report, read('scripts/release-exceptions.json'), Date.now());
  const archives = checkCandidate(sha, id);
  if (verify) {
    verifyReview(RELEASE_REVIEW, sha, archives, Date.now());
    appendFileSync(GITHUB_OUTPUT, `run=${id}\nids=${archives.map(a => a.id).join(',')}\n`);
  } else {
    const dir = process.argv[3];
    ok(dir, 'Provide the directory with all five ZIP archives');
    const value = review(id, sha, archives, Date.now());
    for (const a of archives) {
      await checkDownload(resolve(dir, `${a.name}.zip`), a.digest);
      console.log(a.name, a.id, a.digest);
    }
    console.log(`DIYA_RELEASE_REVIEW=${value}`);
  }
}
