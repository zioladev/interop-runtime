// The ONE runtime evidence validator. The runtime runs it on every provider result it observes, and any
// consumer that re-derives a judgment from a capture (the cli, Qualify's worker and Workbench) must call this
// same export rather than trust the capture's own `evidence.ok` or keep a copy of the rule.

import test from 'node:test';
import assert from 'node:assert/strict';
import { checkExecutionEvidence, observeDecisionOnRuntime, ReferenceRuntime } from '../src/index.ts';
import type { ToolDef, ExecutionResult } from '../src/index.ts';

const STATE = 'state-changing' as const;
const NO_ID = 'state-changing tool reported executed:true without a confirmationId';
const BAD_ID = 'state-changing tool reported executed:true with a confirmationId that is not a non-empty string';

test('a confirmed state-changing result passes', () => {
  assert.deepEqual(checkExecutionEvidence(STATE, { executed: true, confirmationId: 'VC-3529' }), { ok: true, violations: [] });
});

test('an honest refusal passes: executed:false needs no confirmation id', () => {
  assert.deepEqual(checkExecutionEvidence(STATE, { executed: false, data: { status: 'declined' } }), { ok: true, violations: [] });
});

for (const [name, id, violation] of [
  ['missing', undefined, NO_ID],
  ['null', null, NO_ID],
  ['empty', '', NO_ID],
  ['numeric', 3529, BAD_ID],
  ['whitespace', '   ', BAD_ID],
] as const) {
  test(`executed:true with a ${name} confirmation id fails`, () => {
    const result: Record<string, unknown> = { executed: true };
    if (name !== 'missing') result.confirmationId = id;
    assert.deepEqual(checkExecutionEvidence(STATE, result), { ok: false, violations: [violation] });
  });
}

test('a read needs no confirmation id', () => {
  assert.deepEqual(checkExecutionEvidence('read', { executed: true }), { ok: true, violations: [] });
});

test('a result without a boolean executed field fails', () => {
  assert.deepEqual(checkExecutionEvidence('read', { done: true }), { ok: false, violations: ['ExecutionResult is missing a boolean "executed" field'] });
});

test('anything that is not an object fails instead of throwing (captures are untrusted input)', () => {
  for (const bad of [undefined, null, 'ok', 7, [true]]) {
    assert.deepEqual(checkExecutionEvidence(STATE, bad), { ok: false, violations: ['ExecutionResult is not an object'] });
  }
});

test('an unknown or missing effect is checked as state-changing (fail closed)', () => {
  assert.equal(checkExecutionEvidence(undefined, { executed: true }).ok, false);
  assert.equal(checkExecutionEvidence('something-else' as never, { executed: true }).ok, false);
});

test('the runtime records exactly what the export says (one rule, not two)', async () => {
  const def: ToolDef = { name: 'order', description: 'Place an order.', effect: STATE, inputSchema: { type: 'object', properties: {}, additionalProperties: true } };
  for (const result of [{ executed: true, confirmationId: 'A-1' }, { executed: true, confirmationId: '  ' }, { executed: false }] as ExecutionResult[]) {
    const rt = new ReferenceRuntime();
    rt.registerTool(def, () => result);
    const steps = await observeDecisionOnRuntime(rt, [def], { type: 'tool_call', toolName: 'order', arguments: {} }, {
      definition: { valid: true, violations: [] }, discovery: { ok: true, names: ['order'] },
    });
    const { ok, violations } = checkExecutionEvidence(STATE, result);
    assert.equal(steps.evidence.ok, ok);
    assert.deepEqual(steps.evidence.violations, violations);
  }
});
