import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommitMessageFile, checkRange, checkText } from './check-commit-messages.mjs';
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
