import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const rubricPath = resolve(root, 'docs', 'RUBRIC.md');
const hashPath = resolve(root, 'scripts', 'rubric.sha256');
const expected = readFileSync(hashPath, 'utf8').trim().toLowerCase();
const actual = createHash('sha256').update(readFileSync(rubricPath)).digest('hex').toLowerCase();

if (actual !== expected) {
  console.error(
    `FAIL: docs/RUBRIC.md integrity mismatch!\n  expected: ${expected}\n  actual:   ${actual}`,
  );
  process.exit(1);
}
console.log(`PASS: docs/RUBRIC.md sha256 matches frozen hash (${actual})`);
