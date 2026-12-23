// GitHub dependency graph compare, one array per page from gh --paginate --slurp.
import { ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Unknown licenses need explicit review, not a substring match on an SPDX expression.
const allowed = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  '(MIT OR CC0-1.0)',
  '(WTFPL OR MIT)',
  'WTFPL OR ISC',
]);
export function review(changes) {
  ok(Array.isArray(changes), 'Missing dependency diff');
  for (const item of changes) {
    if (item.change_type === 'removed') continue;
    ok(
      item.change_type === 'added' && Array.isArray(item.vulnerabilities),
      'Incomplete dependency diff'
    );
    for (const advisory of item.vulnerabilities)
      ok(
        ['low', 'moderate'].includes(advisory.severity),
        'Review the new advisory in the dependency diff'
      );
    if (item.ecosystem === 'npm')
      ok(allowed.has(item.license), 'Review the new npm license in the dependency diff');
  }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pages = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  ok(Array.isArray(pages) && pages.length, 'No dependency review response');
  pages.forEach(review);
}
