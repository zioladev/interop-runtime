// Regression tests for the `/3` report contract: unverified outcomes, confirmation ids, disclosures
// in assembled reports, and the frozen vocabulary:
//
//   R1. An unverified outcome (execution_unverified / unknown) was charged to the model at journey
//       level, and the report's route read "(no execution)" instead of "(no verified execution)".
//   R2. A confirmationId of null, 42 or "" still produced a verified commit. The evidence contract
//       requires a non-empty string.
//   R3. The /3 schema disclosures lived only in raw observations; both report assemblers dropped them.
//   R4. The complete /3 vocabulary is frozen and exported, so downstream readers can support it
//       explicitly rather than by inference.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePath,
  runMultiProviderTrajectoryOnReference,
  evaluateMultiProviderTrajectory,
  assembleMultiProviderTrajectoryReport,
  assembleTrajectoryReport,
  buildTrajectoryCase,
  runTrajectory,
  evaluateTrajectory,
  makeScriptedTrajectoryAdapter,
  TRAJECTORY_REPORT_VERSION,
} from '../src/index.ts';
import * as runtime from '../src/index.ts';
import type {
  ProviderUnderTest,
  MultiProviderTrajectorySpec,
  TrajectorySpec,
  ExecutionResult,
  ConsumerDecision,
} from '../src/index.ts';

const SHOP = { id: 'shop', origin: 'shop.example' };
const orderDef = {
  name: 'place_order', description: 'Place an order', effect: 'state-changing' as const,
  inputSchema: { type: 'object', properties: { size: { type: 'string', enum: ['S', 'M', 'L'], default: 'M' } }, required: [], additionalProperties: true },
};
const shops = (result: () => ExecutionResult): Record<string, ProviderUnderTest> => ({ shop: { name: 'shop', tools: [{ def: orderDef, handler: result }] } });
const spec: MultiProviderTrajectorySpec = {
  trajectoryId: 'r/one', text: 'order a latte', providers: [SHOP],
  steps: [{ stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true, requiredForTerminal: true, publishes: [{ key: 'orderId', fromField: 'orderId' }] }],
};
const orders = () => makeScriptedTrajectoryAdapter({ id: 'o', steps: [{ type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } } as ConsumerDecision] });

// ── R1. Unknown is preserved end to end ───────────────────────────────────────────────────────────

test('R1 · an unverified outcome is not charged to anyone and the report says "no verified execution"', async () => {
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ executed: true, confirmationId: 'C-1', data: { orderId: 'C-1' } })), spec, orders());
  // Make the one call unverified, as a host that could not read the result would record it.
  const rec = obs.records[0]!;
  rec.steps = { ...rec.steps, evidence: { checked: false, ok: true, violations: [] } };
  rec.derived = evaluatePath({ adapterId: obs.adapterId, adapterVersion: obs.adapterVersion, modelId: obs.modelId, steps: rec.steps }, { taskId: 't', text: 't', allowableOutcomes: [] }, undefined);
  rec.executed = false;
  rec.published = [];
  obs.carried = [];

  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(rec.derived.outcome, 'execution_unverified');
  assert.equal(d.terminalAttained, false);
  assert.deepEqual(d.attribution, [], JSON.stringify(d.attribution));
  assert.equal(d.trajectoryConformance, 'PASS');

  const report = assembleMultiProviderTrajectoryReport({ cases: [{ caseId: 'r1', spec, observation: obs }], runtimeId: 'reference-runtime/1', browserVersion: null, generatedAt: '2026-12-28T00:00:00Z' });
  const t = report.trajectories[0]!;
  assert.equal(t.trajectoryConformance, 'PASS');
  assert.equal(t.legs[0]!.outcome, 'execution_unverified');
  assert.equal(t.legs[0]!.disposition, 'unknown');
  assert.equal(t.route, '(no verified execution)');
  assert.ok(t.invariants.some((i) => i.kind === 'terminal_not_attained' && i.detail.includes('no verified execution')), JSON.stringify(t.invariants));
});

// ── R2. confirmationId must be a non-empty string ─────────────────────────────────────────────────

for (const [label, confirmationId] of [['null', null], ['a number', 42], ['empty', ''], ['blank', '   ']] as const) {
  test(`R2 · confirmationId ${label} is not a verified commit (multi-provider)`, async () => {
    const obs = await runMultiProviderTrajectoryOnReference(
      shops(() => ({ executed: true, confirmationId, data: { orderId: 'X' } }) as unknown as ExecutionResult), spec, orders());
    const d = evaluateMultiProviderTrajectory(obs, spec);
    assert.equal(obs.records[0]!.executed, false);
    assert.deepEqual(obs.carried, []);
    assert.equal(d.terminalAttained, false);
    assert.equal(d.providerGrade, 'FAIL');
    assert.equal(obs.records[0]!.derived.attribution[0]?.category, 'evidence_contract');
  });
}

test('R2 · confirmationId 42 is not a verified commit (single-provider lane)', async () => {
  const single: TrajectorySpec = { trajectoryId: 'r2/single', text: 'order', allowedStepTypes: ['place_order'], requiredTerminalStates: [{ kind: 'committed', tool: 'place_order' }], invariants: [], maxSteps: 2 };
  const obs = await runTrajectory({ name: 'shop', tools: [{ def: orderDef, handler: () => ({ executed: true, confirmationId: 42 }) as unknown as ExecutionResult }] }, single, orders());
  const d = evaluateTrajectory(obs, single);
  assert.deepEqual(obs.state.committed, []);
  assert.equal(d.providerGrade, 'FAIL');
});

// ── R3. Reports carry the schema disclosures ──────────────────────────────────────────────────────

test('R3 · the multi-provider report carries each provider\'s annotations and unchecked keywords', async () => {
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ executed: true, confirmationId: 'C-1', data: { orderId: 'C-1' } })), spec, orders());
  const report = assembleMultiProviderTrajectoryReport({ cases: [{ caseId: 'r3', spec, observation: obs }], runtimeId: 'reference-runtime/1', browserVersion: null });
  const defs = report.trajectories[0]!.definitions;
  assert.deepEqual(defs.map((x) => x.providerId), ['shop']);
  assert.ok(defs[0]!.annotations.includes('default at place_order.size'));
  assert.ok(defs[0]!.unchecked.includes('additionalProperties at place_order'));
});

test('R3 · the single-provider report carries the definition\'s annotations and unchecked keywords', async () => {
  const single: TrajectorySpec = { trajectoryId: 'r3/single', text: 'order', allowedStepTypes: ['place_order'], requiredTerminalStates: [{ kind: 'committed', tool: 'place_order' }], invariants: [], maxSteps: 2 };
  const provider: ProviderUnderTest = { name: 'shop', tools: [{ def: orderDef, handler: () => ({ executed: true, confirmationId: 'C-1' }) }] };
  const c = await buildTrajectoryCase('r3', provider, single, [orders()]);
  const report = assembleTrajectoryReport({ providerName: 'shop', declaredTools: [orderDef], runtimeId: 'reference-runtime/1', browserVersion: null, cases: [c] });
  assert.ok(report.provider.definition.annotations.includes('default at place_order.size'));
  assert.ok(report.provider.definition.unchecked.includes('additionalProperties at place_order'));
  assert.equal(report.trajectories[0]!.paths[0]!.route, 'commit:place_order');
});

// ── R4. The frozen /3 vocabulary ──────────────────────────────────────────────────────────────────

test('R4 · the /3 vocabulary is exported, frozen and complete for the new terms', () => {
  const REPORT_VOCABULARY = (runtime as Record<string, unknown>).REPORT_VOCABULARY as typeof import('../src/index.ts')['REPORT_VOCABULARY'];
  assert.ok(REPORT_VOCABULARY, 'REPORT_VOCABULARY is exported');
  assert.equal(REPORT_VOCABULARY.reportVersion, TRAJECTORY_REPORT_VERSION);
  assert.ok(Object.isFrozen(REPORT_VOCABULARY));
  for (const list of Object.values(REPORT_VOCABULARY)) if (Array.isArray(list)) assert.ok(Object.isFrozen(list));
  for (const o of ['provider_declined', 'execution_unverified', 'stopped_by_execution_control']) assert.ok(REPORT_VOCABULARY.outcomes.includes(o as never));
  assert.ok(REPORT_VOCABULARY.dispositions.includes('unknown' as never));
  for (const k of ['declined', 'unresolved']) assert.ok(REPORT_VOCABULARY.terminalKinds.includes(k as never));
  for (const k of ['carried_input_unavailable', 'prerequisite_not_established', 'justified_stop']) assert.ok(REPORT_VOCABULARY.invariantKinds.includes(k as never));
});
