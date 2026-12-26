// Enforce the AGENTS.md rule: every commit message line fits in 80 columns.
// Called by the Git hook (`--msg-file`) and CI (`--range base..head`).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMIT = 80;

export function checkText(text) {
  const violations = [];
  let subject = '';
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    if (!subject) subject = line;
    if (line.length > LIMIT) {
      violations.push({ line: index + 1, length: line.length, text: line });
    }
  });
  return { violations, subject };
}

export function checkCommitMessageFile(path) {
  return checkText(readFileSync(path, 'utf8'));
}

export function checkRange(range) {
  const body = execFileSync('git', ['log', '--format=%B', range], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  return checkText(body);
}

function warn(message) {
  process.stderr.write('warning: ' + message + '\n');
}

function fail(message) {
  process.stderr.write(message + '\n');
  process.exit(1);
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[3];
  if (process.argv[2] === '--msg-file' && file) {
    const result = checkCommitMessageFile(file);
    if (result.violations.length) {
      const lines = result.violations
        .map(v => `  line ${v.line}: ${v.length} columns (limit ${LIMIT})`)
        .join('\n');
      fail('Commit messages must stay within 80 columns:\n' + lines);
    }
    if (
      result.subject &&
      !/^[a-z]+(\([^)]*\))?: /.test(result.subject) &&
      !/^Merge /.test(result.subject) &&
      !/^fixup! /.test(result.subject) &&
      !/^squash! /.test(result.subject)
    ) {
      warn('Use a conventional subject like "fix(scope): description".');
    }
    process.exit(0);
  }

  if (process.argv[2] === '--range' && file) {
    const result = checkRange(file);
    if (result.violations.length) {
      const lines = result.violations.map(v => `  line ${v.line}: ${v.length} columns`).join('\n');
      fail('New commit messages must stay within 80 columns:\n' + lines);
    }
    process.exit(0);
  }

  process.stderr.write('Usage: --msg-file <path> | --range <base>..<head>\n');
  process.exit(2);
}
