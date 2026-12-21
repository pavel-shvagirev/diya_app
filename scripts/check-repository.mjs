// No project dependencies: this check runs before npm ci.
import { ok } from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pairs = [
  'README',
  'CHANGELOG',
  'CONTRIBUTING',
  'CODE_OF_CONDUCT',
  'SECURITY',
  'docs/ARCHITECTURE',
  'docs/RELEASING',
  'docs/SIGN_IN',
];

export function checkPaths(paths) {
  for (const path of paths) {
    const parts = path.toLowerCase().split('/');
    const file = parts.pop();
    const local = parts.some(part => ['.etc', 'plans', '.diya-dev', 'node_modules'].includes(part));
    const env = file !== '.env.example' && /^\.env(?:\.|$)/.test(file);
    const data = /\.(?:pem|p12|pfx|key|log|(?:sqlite3?|db)(?:-wal|-shm|-journal)?)$/.test(file);
    ok(!local && !env && !data, 'Remove private paths from the Git index');
  }
}

export function checkDocs(version, read) {
  const releases = lang =>
    read(`CHANGELOG${lang}.md`).match(/^## \[\d+\.\d+\.\d+\] - \d{4}-\d{2}-\d{2}$/gm) ?? [];
  const ru = releases('');
  const en = releases('.en');
  ok(ru[0]?.startsWith(`## [${version}] `), 'Check the package and changelog versions');
  ok(ru.join('\n') === en.join('\n'), 'Check RU/EN version headings and dates');
  // Examples can refer to an older public release while the next version is being prepared.
  const example = lang => read(`README${lang}.md`).match(/^gh attestation verify .*$/m)?.[0];
  const command = example('');
  ok(command && command === example('.en'), 'Check RU/EN verification commands');
  const tag = command.match(/--source-ref refs\/tags\/v(\d+\.\d+\.\d+)(?: |$)/)?.[1];
  ok(
    tag &&
      command.startsWith(`gh attestation verify diya-${tag}-`) &&
      ru.some(line => line.startsWith(`## [${tag}] `)),
    'Check the example filename and tag'
  );
}

export function checkWhitespace(base, cwd) {
  ok(base === 'HEAD' || /^[a-f0-9]{40}$/.test(base), 'Expected a full base SHA');
  const result = spawnSync('git', ['diff', '--check', base, '--'], { cwd });
  if (result.status !== 0) throw new Error('Run git diff --check locally');
}

export function checkPairs(paths) {
  for (const name of pairs) {
    ok(paths.has(`${name}.md`) && paths.has(`${name}.en.md`), `Missing document pair: ${name}`);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const list = (...args) => execFileSync('git', ['ls-files', '-z', ...args], { encoding: 'utf8' });
  const paths = new Set(list('--cached', '--others', '--exclude-standard').split('\0'));
  checkPaths(paths);
  ok(
    !list('--cached', '--ignored', '--exclude-per-directory=.gitignore'),
    'Ignored files in the Git index'
  );
  checkPairs(paths);
  const read = path => readFileSync(path, 'utf8');
  checkDocs(JSON.parse(read('package.json')).version, read);
  checkWhitespace(process.argv[2] ?? 'HEAD');
}
