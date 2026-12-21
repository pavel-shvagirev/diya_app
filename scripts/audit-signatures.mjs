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
      env: cache ? { ...process.env, npm_config_cache: cache } : process.env,
    });
  } finally {
    if (cache) rmSync(cache, { recursive: true, force: true });
  }
}

export async function verify(run = audit, wait = sleep) {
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
    if (status !== 1 || invalid || missing || !transient.has(code) || attempt >= 2) {
      throw new Error(`npm audit signatures failed: ${code ?? 'unexpected result'}`);
    }
    const delay = 20000 * (attempt + 1);
    console.warn(`npm audit signatures: ${code}, retrying in ${delay / 1000}s`);
    await wait(delay);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verify();
