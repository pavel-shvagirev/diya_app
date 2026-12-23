import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { checkDocs, checkPairs, checkPaths, checkWhitespace } from './check-repository.mjs';

test('a missing translation fails the pair check', () => {
  const files = new Set(execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0'));
  checkPairs(files);
  files.delete('docs/SIGN_IN.en.md');
  assert.throws(() => checkPairs(files), /Missing document pair/);
});

test('exclude private paths even if ignore rules change', () => {
  checkPaths(['assets/icon.png', 'build/icon.png', '.env.example']);
  for (const file of [
    'plans/note.md',
    'a/.ENV.local',
    '.etc/report',
    'a/key.p12',
    'db.sqlite-wal',
  ]) {
    assert.throws(() => checkPaths([file]), /private/);
  }
});

test('workflow badges track main and link to real workflows in both languages', () => {
  const read = path =>
    execFileSync('git', ['ls-files', '--error-unmatch', path], { encoding: 'utf8' }).trim();
  for (const name of ['ci', 'codeql', 'release']) {
    const path = `.github/workflows/${name}.yml`;
    assert.equal(read(path), path);
    for (const lang of ['', '.en']) {
      const badges = readFileSync(`README${lang}.md`, 'utf8').split('\n');
      assert.ok(
        badges.some(
          l =>
            l.includes(`/${name}.yml/badge.svg?branch=main`) &&
            l.includes(`/${name}.yml?query=branch%3Amain`)
        )
      );
      assert.ok(badges.some(l => l.endsWith('](LICENSE)')));
    }
  }
});

test('both languages must reference matching releases and tags', () => {
  const entry = '## [1.0.0] - 2026-01-01';
  const example =
    'gh attestation verify diya-1.0.0-linux-aarch64.rpm --source-ref refs/tags/v1.0.0';
  const docs = {
    'CHANGELOG.md': entry,
    'CHANGELOG.en.md': entry,
    'README.md': example,
    'README.en.md': example,
  };
  checkDocs('1.0.0', file => docs[file]);
  assert.throws(() => checkDocs('1.0.1', file => docs[file]));
  docs['README.md'] = example.replace('v1.0.0', 'v1.0.1');
  assert.throws(() => checkDocs('1.0.0', file => docs[file]));
  docs['README.md'] = example;
  docs['CHANGELOG.en.md'] = entry.replace('01-01', '01-02');
  assert.throws(() => checkDocs('1.0.0', file => docs[file]));
});

test('check added whitespace without printing file contents', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'diya-diff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '-q');
  const base = git('write-tree');
  writeFileSync(join(cwd, 'file.txt'), 'ok\n');
  git('add', 'file.txt');
  checkWhitespace(base, cwd);
  writeFileSync(join(cwd, 'file.txt'), 'fixture  \n');
  assert.throws(() => checkWhitespace(base, cwd), { message: 'Run git diff --check locally' });
});
