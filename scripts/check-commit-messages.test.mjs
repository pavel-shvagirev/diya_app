import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  checkCommitMessageFile,
  checkRange,
  checkText,
  isAutoMergeSubject,
} from './check-commit-messages.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('commit message line width', () => {
  it('accepts a message that fits', () => {
    assert.deepEqual(checkText('build: update chokidar\n\nShort body line.\n').violations, []);
  });

  it('rejects a subject over 80 columns', () => {
    assert.equal(checkText('a'.repeat(81) + '\n').violations.length, 1);
  });

  it('rejects a long body line and reports its number', () => {
    const result = checkText('fix(trash): restore subtrees\n\n' + 'b'.repeat(90) + '\n');
    assert.equal(result.violations.length, 1);
    assert.equal(result.violations[0].line, 3);
  });

  it('reads the file the commit-msg hook passes', () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'message-'));
    const file = join(dir, 'COMMIT_MSG');
    writeFileSync(
      file,
      'docs: add build comparison section\n\nBody stays within eighty columns.\n'
    );
    assert.equal(checkCommitMessageFile(file).violations.length, 0);
    writeFileSync(file, 'x'.repeat(81) + '\n');
    assert.equal(checkCommitMessageFile(file).violations.length, 1);
  });

  it('tolerates blank lines', () => {
    assert.equal(checkText('\n\nfix: one line\n\n').violations.length, 0);
  });

  it('flags the real over-80 lines in recent main history', () => {
    const result = checkRange(
      'dd674feb605cb3fec7e207f08508a4507d4f5db8..44057f268eadba60653db5b7b79ba8c3985a7db1'
    );
    assert.equal(
      result.violations.some(v => v.length > 80),
      true
    );
  });
});

describe('checkRange skips GitHub auto-merge commits', () => {
  it('recognises merge-ref and pull-request merge subjects', () => {
    assert.equal(
      isAutoMergeSubject(
        'Merge 4a72391ff872336bf861cd68fe7b2051de7de678 into 44057f268eadba60653db5b7b79ba8c3985a7db1'
      ),
      true
    );
    assert.equal(
      isAutoMergeSubject(
        'Merge pull request #56 from owner/branch-name-with-a-long-rest-of-the-line'
      ),
      true
    );
    assert.equal(
      isAutoMergeSubject(
        'docs: change something long enough to look like a merge style merge message'
      ),
      false
    );
    assert.equal(isAutoMergeSubject('Merge branch main'), false);
  });

  it('skips the merge-ref commit GitHub checks out for PR runs', () => {
    const subject =
      'Merge 4a72391ff872336bf861cd68fe7b2051de7de678 into 44057f268eadba60653db5b7b79ba8c3985a7db1';
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
    const parent = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const child = execFileSync('git', ['commit-tree', tree, '-p', parent, '-m', subject], {
      encoding: 'utf8',
    }).trim();
    const result = checkRange(`${parent}..${child}`);
    assert.deepEqual(result.violations, []);
  });

  it('still flags a long body line in a non-merge commit', () => {
    const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
    const parent = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const child = execFileSync(
      'git',
      ['commit-tree', tree, '-p', parent, '-m', 'fix: restore subtrees\n\n' + 'b'.repeat(90)],
      { encoding: 'utf8' }
    ).trim();
    const result = checkRange(`${parent}..${child}`);
    assert.equal(
      result.violations.some(v => v.length > 80),
      true
    );
  });
});
