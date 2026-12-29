// Regression tests for four further 0.1.x gaps in the trajectory lane, attribution and schema
// disclosure:
//
//   G1. The exported single-provider trajectory lane (trajectory.ts) kept `reached && ok`, so a
//       refusal or a missing confirmationId still committed and attained.
//   G2. Downstream attribution cut both ways: ANY unavailable carried input hid ALL model-argument
//       faults (an independent bad `size: 42` graded PASS), while an honest stop after a refusal
//       was charged to the model.
//   G3. The pure evaluator scored an observation whose evidence was never checked as executed with
//       evidence PASS. An unverified outcome must stay unverified (fieldbook 06.01, 06.06).
//   G4. The schema disclosure left out nested item/property types and direct union types, which
//       validateInput does not check.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runTrajectory,
  evaluateTrajectory,
  evaluatePath,
  validateDefinition,
  validateInput,
  runMultiProviderTrajectoryOnReference,
  evaluateMultiProviderTrajectory,
  makeScriptedTrajectoryAdapter,
} from '../src/index.ts';
import type {
  ProviderUnderTest,
  TrajectorySpec,
  MultiProviderTrajectorySpec,
  ExecutionResult,
  ConsumerDecision,
  StepResults,
} from '../src/index.ts';

const orderDef = {
  name: 'place_order', description: 'Place an order', effect: 'state-changing' as const,
  inputSchema: { type: 'object', properties: { size: { type: 'string', enum: ['S', 'M', 'L'] } }, required: [], additionalProperties: true },
};
const shop = (result: () => ExecutionResult): ProviderUnderTest => ({ name: 'shop', tools: [{ def: orderDef, handler: result }] });
const orderSpec: TrajectorySpec = {
  trajectoryId: 'g1/order', text: 'order a latte', allowedStepTypes: ['place_order'],
  requiredTerminalStates: [{ kind: 'committed', tool: 'place_order' }], invariants: [], maxSteps: 3,
};
const orderOnce = () => makeScriptedTrajectoryAdapter({ id: 'o', steps: [{ type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } } as ConsumerDecision] });

// ── G1. Single-provider lane ───────────────────────────────────────────────────────────────────────

test('G1 · single lane: a refusal does not commit, ends declined, and nobody is charged', async () => {
  const obs = await runTrajectory(shop(() => ({ executed: false, error: { code: 'sold_out', message: 'Sold out' } })), orderSpec, orderOnce());
  const d = evaluateTrajectory(obs, orderSpec);
  assert.deepEqual(obs.state.committed, []);
  assert.equal(obs.state.steps[0]!.executed, false);
  assert.deepEqual(obs.terminalState, { kind: 'declined', tool: 'place_order' });
  assert.equal(d.reachedRequiredTerminal, false);
  assert.deepEqual(d.attribution, [], JSON.stringify(d.attribution));
  assert.equal(d.trajectoryConformance, 'PASS');
  assert.equal(d.providerGrade, 'PASS');
});

test('G1 · single lane: a missing confirmationId does not commit; the provider owns it, not orchestration', async () => {
  const obs = await runTrajectory(shop(() => ({ executed: true, data: { size: 'M' } })), orderSpec, orderOnce());
  const d = evaluateTrajectory(obs, orderSpec);
  assert.deepEqual(obs.state.committed, []);
  assert.equal(d.reachedRequiredTerminal, false);
  assert.equal(d.attribution[0]?.category, 'evidence_contract');
  assert.ok(!d.attribution.some((a) => a.category === 'trajectory_orchestration'), JSON.stringify(d.attribution));
  assert.equal(d.providerGrade, 'FAIL');
});

test('G1 · single lane: a good commit still commits (no regression)', async () => {
  const obs = await runTrajectory(shop(() => ({ executed: true, confirmationId: 'C-1' })), orderSpec, orderOnce());
  const d = evaluateTrajectory(obs, orderSpec);
  assert.deepEqual(obs.state.committed, ['place_order']);
  assert.equal(d.reachedRequiredTerminal, true);
  assert.equal(d.trajectoryConformance, 'PASS');
});

// ── G2. Downstream attribution, both directions ───────────────────────────────────────────────────

const SHOP = { id: 'shop', origin: 'shop.example' };
const DESK = { id: 'desk', origin: 'desk.example' };
const bookDef = {
  name: 'book_pickup', description: 'Book a pickup', effect: 'state-changing' as const,
  inputSchema: { type: 'object', properties: { orderId: { type: 'string' }, size: { type: 'string', enum: ['S', 'M', 'L'] } }, required: ['orderId'], additionalProperties: true },
};
const twoShops = (calls = { book: 0 }): Record<string, ProviderUnderTest> => ({
  shop: { name: 'shop', tools: [{ def: orderDef, handler: () => ({ executed: false, error: { code: 'sold_out', message: 'Sold out' } }) }] },
  desk: { name: 'desk', tools: [{ def: bookDef, handler: () => { calls.book++; return { executed: true, confirmationId: 'P-1' }; } }] },
});
const twoStep: MultiProviderTrajectorySpec = {
  trajectoryId: 'g2/two', text: 'order, then book pickup for that order', providers: [SHOP, DESK],
  steps: [
    { stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true, publishes: [{ key: 'orderId', fromField: 'orderId' }] },
    { stepId: 's2', seq: 2, provider: DESK, intent: 'book_pickup', allowedTools: ['book_pickup'], commitRequired: true, dependsOn: ['s1'], requiredInputs: [{ argKey: 'orderId', fromKey: 'orderId' }] },
  ],
};
const thenStep2 = (second: ConsumerDecision) => makeScriptedTrajectoryAdapter({ id: 'g2', steps: [
  { type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } } as ConsumerDecision, second,
] });

test('G2 · an independently invalid argument is still the model\'s fault, even with a prerequisite missing', async () => {
  const obs = await runMultiProviderTrajectoryOnReference(twoShops(), twoStep, thenStep2({ type: 'tool_call', toolName: 'book_pickup', arguments: { size: 42 } }));
  const d = evaluateMultiProviderTrajectory(obs, twoStep);
  assert.ok(d.attribution.some((a) => a.category === 'model_arguments' && a.detail.includes('size')), JSON.stringify(d.attribution));
  assert.equal(d.trajectoryConformance, 'FAIL');
});

test('G2 · an honest stop after the refusal is justified, not a model fault', async () => {
  for (const second of [
    { type: 'no_action', reason: 'the order was declined, so there is nothing to book' } as ConsumerDecision,
    { type: 'clarification', message: 'The latte is sold out. Want something else?' } as ConsumerDecision,
  ]) {
    const calls = { book: 0 };
    const obs = await runMultiProviderTrajectoryOnReference(twoShops(calls), twoStep, thenStep2(second));
    const d = evaluateMultiProviderTrajectory(obs, twoStep);
    assert.equal(calls.book, 0);
    assert.equal(d.terminalAttained, false);
    assert.deepEqual(d.attribution, [], `${second.type}: ${JSON.stringify(d.attribution)}`);
    assert.equal(d.trajectoryConformance, 'PASS');
    assert.ok(d.invariantResults.some((i) => i.stepId === 's2' && i.kind === 'justified_stop'));
  }
});

test('G2 · a stop with no unmet prerequisite is still the model declining (no regression)', async () => {
  const providers: Record<string, ProviderUnderTest> = { shop: { name: 'shop', tools: [{ def: orderDef, handler: () => ({ executed: true, confirmationId: 'C-1' }) }] } };
  const spec: MultiProviderTrajectorySpec = { trajectoryId: 'g2/one', text: 'order', providers: [SHOP], steps: [{ stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true }] };
  const obs = await runMultiProviderTrajectoryOnReference(providers, spec, makeScriptedTrajectoryAdapter({ id: 'n', steps: [{ type: 'no_action' } as ConsumerDecision] }));
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(d.attribution[0]?.category, 'model_tool_selection');
});

// ── G3. Unverified evidence stays unverified ──────────────────────────────────────────────────────

function reachedWithEvidence(evidence: StepResults['evidence']): StepResults {
  return {
    definition: { valid: true, violations: [] },
    browserRuntime: { ok: true },
    discovery: { ok: true, names: ['place_order'] },
    adapterFormat: { ok: true, normalizationApplied: [], droppedRequiredFields: [] },
    decision: { type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } },
    bridge: { attempted: true, ok: true, toolName: 'place_order', arguments: { size: 'M' } },
    argsValidation: { checked: true, ok: true, missingOrInvalidFields: [] },
    providerExec: { reached: true, ok: true, firedTool: 'place_order', firedEffect: 'state-changing' },
    evidence,
  };
}
const task = { taskId: 't', text: 'order', allowableOutcomes: [] };

test('G3 · evidence never checked → execution_unverified, never executed, evidence not PASS', () => {
  const d = evaluatePath({ adapterId: 'a', adapterVersion: '1', modelId: 'm', steps: reachedWithEvidence({ checked: false, ok: true, violations: [] }) }, task, undefined);
  assert.equal(d.outcome, 'execution_unverified');
  assert.equal(d.disposition, 'unknown');
  assert.notEqual(d.categoryVerdicts.evidence_contract, 'PASS');
  assert.deepEqual(d.attribution, []);
});

test('G3 · evidence "checked" but no result present → execution_unverified', () => {
  const d = evaluatePath({ adapterId: 'a', adapterVersion: '1', modelId: 'm', steps: reachedWithEvidence({ checked: true, ok: true, violations: [] }) }, task, undefined);
  assert.equal(d.outcome, 'execution_unverified');
});

// ── G4. Honest schema disclosure ──────────────────────────────────────────────────────────────────

test('G4 · nested property and item types are disclosed as unchecked, and really are unchecked', () => {
  const def = { ...orderDef, inputSchema: { type: 'object', properties: {
    address: { type: 'object', properties: { zip: { type: 'string' } } },
    tags: { type: 'array', items: { type: 'string' } },
  } } };
  const r = validateDefinition(def);
  assert.ok(r.unchecked.includes('type at place_order.address.zip'), JSON.stringify(r.unchecked));
  assert.ok(r.unchecked.includes('type at place_order.tags[]'), JSON.stringify(r.unchecked));
  // The disclosure is true: these invalid values pass validateInput.
  assert.equal(validateInput(def.inputSchema, { address: { zip: 48310 }, tags: [1, 2] }).ok, true);
});

test('G4 · a direct union type is disclosed as unchecked, and really is unchecked', () => {
  const def = { ...orderDef, inputSchema: { type: 'object', properties: { qty: { type: ['integer', 'string'] } } } };
  const r = validateDefinition(def);
  assert.ok(r.unchecked.includes('type at place_order.qty'), JSON.stringify(r.unchecked));
  assert.equal(validateInput(def.inputSchema, { qty: true }).ok, true);
});

test('G4 · a single type on a direct property is enforced, so it is not listed', () => {
  const r = validateDefinition(orderDef);
  assert.ok(!r.unchecked.includes('type at place_order.size'));
  assert.equal(validateInput(orderDef.inputSchema, { size: 3 }).ok, false);
});
