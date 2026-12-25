// Run before loading any project dependencies. npm 10 returns { invalid, missing } on stdout.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// npm 10 also stores Sigstore TUF data in the cache. Each retry starts with a fresh one.
const transient = new Set([
  'FETCH_ERROR',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EMISSINGSIGNATUREKEY',
]);

// npm 10 JSON reports invalid signatures, but not packages with no provenance.
// Require both a lookup in this audit and a SLSA statement in the response npm verified.
export async function checkProvenance(packages, policy, log, hasStatement) {
  const urls = new Map();
  for (const match of log.matchAll(
    /https:\/\/registry\.npmjs\.org\/-\/npm\/v1\/attestations\/([^\s]+)/g
  )) {
    urls.set(decodeURIComponent(match[1]), match[0]);
  }
  const checked = new Set();
  for (const [path, pkg] of Object.entries(packages)) {
    const name = path.split('node_modules/').at(-1);
    const id = `${name}@${pkg.version}`;
    if (!policy.required.includes(name) || policy.exceptions.includes(id) || checked.has(id))
      continue;
    if (!urls.has(id) || !(await hasStatement(urls.get(id))))
      throw new Error(`Missing provenance: ${id}`);
    checked.add(id);
  }
  return checked.size;
}

export function npmModule(name) {
  // Use only npm's bundled modules, never dependencies from the candidate's node_modules.
  const bin = dirname(process.execPath);
  const modules =
    process.platform === 'win32' ? join(bin, 'node_modules') : resolve(bin, '../lib/node_modules');
  return createRequire(import.meta.url)(join(modules, 'npm/node_modules', name));
}

// Exact responses previously verified by npm. Never supply keys or edit signed content.
const pinned = new Map([
  ['pkijs@3.4.3', 'f0c43cf13f8cd8fd64a0c243f04b03c182d5df68218efcfaec93c675cc3f2369'],
  ['semver@5.7.3', 'df819950342c383c77d42ff5ebfdaf43ed446d303fc282664a0c1f34677cb41a'],
  ['electron-publish@26.18.0', '245ea15e2a48a51a4be4c4bc1ff4b19bf9f209cdc78d086924e906a3611f672c'],
]);

export function verifyBundle(id, data) {
  if (createHash('sha256').update(data).digest('hex') !== pinned.get(id))
    throw new Error('Unexpected npm attestation digest');
}

// npm 10 reads these immutable responses from its private retry cache. A digest only
// identifies the input: npm must still verify both publish and SLSA attestations.
export async function seedAttestations(cache) {
  const store = npmModule('cacache');
  for (const id of pinned.keys()) {
    const data = readFileSync(new URL(`./attestations/${id}.attestation`, import.meta.url));
    verifyBundle(id, data);
    const url = `https://registry.npmjs.org/-/npm/v1/attestations/${id}`;
    await store.put(join(cache, '_cacache'), `make-fetch-happen:request-cache:${url}`, data, {
      metadata: {
        url,
        time: Date.now(),
        options: { compress: true },
        reqHeaders: {},
        resHeaders: { 'cache-control': 'max-age=3600', 'content-type': 'application/json' },
      },
    });
  }
}

function npmCache() {
  return execFileSync('npm', ['config', 'get', 'cache'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  }).trim();
}

async function checkCache(dir, log) {
  const reader = npmModule('cacache');
  const policy = JSON.parse(readFileSync(new URL('./provenance.json', import.meta.url), 'utf8'));
  const { packages } = JSON.parse(readFileSync('node_modules/.package-lock.json', 'utf8'));
  const count = await checkProvenance(packages, policy, log, async url => {
    const { data } = await reader.get(
      join(dir, '_cacache'),
      `make-fetch-happen:request-cache:${url}`
    );
    return JSON.parse(data).attestations.some(({ predicateType, bundle }) => {
      if (
        !['https://slsa.dev/provenance/v1', 'https://slsa.dev/provenance/v0.2'].includes(
          predicateType
        )
      )
        return false;
      const payload = Buffer.from(bundle.dsseEnvelope.payload, 'base64');
      return JSON.parse(payload).predicateType === predicateType;
    });
  });
  if (!count) throw new Error('Empty provenance check');
  console.log(`Verified provenance for ${count} package versions`);
}

export async function audit(attempt, run = spawnSync) {
  // Do not reuse a malformed response cached by the previous attempt.
  const cache = attempt ? mkdtempSync(join(tmpdir(), 'diya-npm-')) : npmCache();
  try {
    if (attempt) await seedAttestations(cache);
    // npm verifies attestations in parallel. Finish updating trusted_root.json before
    // those workers can read or replace the same file in a cold cache.
    const tuf = npmModule('@sigstore/tuf');
    try {
      await tuf.getTrustedRoot({ cachePath: join(cache, '_tuf') });
    } catch {
      throw new Error('Sigstore trusted root verification failed');
    }
    const result = run('npm', ['audit', 'signatures', '--json', '--loglevel=http'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        npm_config_maxsockets: attempt ? '8' : '4',
        npm_config_cache: cache,
      },
    });
    if (result.status === 0) await checkCache(cache, result.stderr);
    return result;
  } finally {
    if (attempt) rmSync(cache, { recursive: true, force: true });
  }
}

// Log the package identifier only, never raw registry content or signed URLs.
function packageId(summary) {
  const match = String(summary ?? '').match(
    /(?:^|\/attestations\/)((?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+[\w.+-]*)(?:\s|$)/
  );
  return match?.[1];
}

function keySource(summary) {
  const text = String(summary ?? '');
  if (text.includes(' has a registry signature')) return 'registry';
  if (text.includes(' has attestations')) return 'attestation';
  return '';
}

// npm's raw report also contains registry URLs, signatures and untrusted messages.
function finding(entry, fallback) {
  const candidate = `${entry?.name}@${entry?.version}`;
  const id = packageId(candidate) === candidate ? candidate : 'unknown';
  if (entry?.code === 'EINTEGRITYSIGNATURE') return `${id} EINTEGRITYSIGNATURE`;
  if (entry?.code !== 'EATTESTATIONVERIFY') return `${id} ${fallback}`;
  const predicate = entry.predicateType;
  let kind = 'other';
  if (predicate === 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1')
    kind = 'publish';
  if (['https://slsa.dev/provenance/v1', 'https://slsa.dev/provenance/v0.2'].includes(predicate))
    kind = 'SLSA';
  const detail =
    entry.message === `${id} failed to verify attestation: Unexpected end of JSON input`
      ? ' [incomplete JSON]'
      : '';
  return `${id} EATTESTATIONVERIFY (${kind})${detail}`;
}

export async function verify(run = audit, wait = sleep) {
  for (let attempt = 0; ; attempt++) {
    const { status, stdout, error } = await run(attempt);
    if (error) throw error;
    const report = JSON.parse(stdout);
    const { invalid, missing } = report;
    if (Array.isArray(invalid) && Array.isArray(missing)) {
      if (status === 0 && !report.error && !invalid.length && !missing.length) return;
      const details = [
        `npm audit signatures failed: ${invalid.length} invalid, ${missing.length} missing`,
        ...invalid.map(entry => finding(entry, 'invalid')),
        ...missing.map(entry => finding(entry, 'missing')),
      ];
      throw new Error(details.join('; '));
    }
    const code = report.error?.code;
    const summary = report.error?.summary;
    const source = code === 'EMISSINGSIGNATUREKEY' ? keySource(summary) : '';
    const id = packageId(summary);
    const label = source ? ` [${source}]` : '';
    const reason = `${code ?? 'unexpected result'}${id ? ` (${id})` : ''}${label}`;
    if (status !== 1 || invalid || missing || attempt >= 2 || !transient.has(code)) {
      throw new Error(`npm audit signatures failed: ${reason}`);
    }
    const delay = 20000 * (attempt + 1);
    console.warn(`npm audit signatures: ${reason}, retrying in ${delay / 1000}s`);
    await wait(delay);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verify();
