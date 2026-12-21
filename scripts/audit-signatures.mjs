// Run before loading any project dependencies. npm 10 returns { invalid, missing } on stdout.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const transient = new Set(['FETCH_ERROR', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);

function audit(attempt) {
  // Do not reuse a malformed response cached by the previous attempt.
  const cache = attempt ? mkdtempSync(join(tmpdir(), 'diya-npm-')) : null;
  try {
    return spawnSync('npm', ['audit', 'signatures', '--json'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        npm_config_maxsockets: ['4', '2', '1'][attempt],
        ...(cache ? { npm_config_cache: cache } : {}),
      },
    });
  } finally {
    if (cache) rmSync(cache, { recursive: true, force: true });
  }
}

// Log the package identifier only, never raw registry content or signed URLs.
function packageLabel(summary) {
  const match = String(summary ?? '').match(
    /(?:^|\/attestations\/)((?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+[\w.+-]*)(?:\s|$)/
  );
  return match ? ` (${match[1]})` : '';
}

export async function verify(run = audit, wait = sleep) {
  let refreshedKeys = false;
  for (let attempt = 0; ; attempt++) {
    const { status, stdout, error } = run(attempt);
    if (error) throw error;
    const report = JSON.parse(stdout);
    const { invalid, missing } = report;
    if (Array.isArray(invalid) && Array.isArray(missing)) {
      if (status === 0 && !report.error && !invalid.length && !missing.length) return;
      throw new Error(
        `npm audit signatures failed: ${invalid.length} invalid, ${missing.length} missing`
      );
    }
    const code = report.error?.code;
    const reason = `${code ?? 'unexpected result'}${packageLabel(report.error?.summary)}`;
    // npm 10 stores Sigstore TUF data under its cache. A new cache forces a new key lookup.
    const refresh = code === 'EMISSINGSIGNATUREKEY' && !refreshedKeys;
    if (status !== 1 || invalid || missing || attempt >= 2 || !(refresh || transient.has(code))) {
      throw new Error(`npm audit signatures failed: ${reason}`);
    }
    if (refresh) refreshedKeys = true;
    const delay = 20000 * (attempt + 1);
    console.warn(`npm audit signatures: ${reason}, retrying in ${delay / 1000}s`);
    await wait(delay);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verify();
