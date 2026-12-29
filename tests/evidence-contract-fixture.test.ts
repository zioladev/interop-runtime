// Shared evidence-contract regression cases. provider-conformance keeps its own copy of this
// rule so that it has zero dependencies. The same fixture file, byte for byte, lives in both packages,
// and both pin it by sha256, so neither copy of the rule or the cases can drift alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { checkExecutionEvidence } from '../src/index.ts';

const file = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'evidence-contract-cases.json');
const bytes = readFileSync(file);
export const EVIDENCE_CASES_SHA256 = '0cc588cfd13bcb897c95e99010e09fc6383deac08d827be202ba81d6486c205d';

test('the shared evidence fixture is the pinned version (change it in both packages together)', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), EVIDENCE_CASES_SHA256);
});

const { cases } = JSON.parse(bytes.toString('utf8')) as { cases: Array<{ name: string; effect: string | null; result: unknown; expected: { ok: boolean; violations: string[] } }> };

for (const c of cases) {
  test(`evidence contract · ${c.name}`, () => {
    assert.deepEqual(checkExecutionEvidence((c.effect ?? undefined) as never, c.result), c.expected);
  });
}
