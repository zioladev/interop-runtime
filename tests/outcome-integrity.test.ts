// Regression tests for the three outcome defects in 0.1.x, plus the evidence-contract gap. Each test
// here fails against 3a03e56 (v0.1.1).
//
//   1. A provider that answers `executed: false` (a valid refusal) was scored as an executed commit:
//      terminal attained, PASS, and the refusal's data published into carried state.
//   1b. A state-changing result that fails the evidence contract (no confirmationId, or no boolean
//      `executed`) still satisfied the commit predicate and published carried values.
//   2. Schema annotations (`title`, `default`, `examples`) graded the provider definition FAIL.
//   3. A correct execution-control stop was charged to the model at journey level
//      ("the model did not commit"), contradicting D45.
//
// Fieldbook: 07.05 (transport success is not operational success), 06.03, 06.04, 07.01, 05.03.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runPath,
  evaluatePath,
  validateDefinition,
  runMultiProviderTrajectoryOnReference,
  evaluateMultiProviderTrajectory,
  makeScriptedTrajectoryAdapter,
  TRAJECTORY_REPORT_VERSION,
} from '../src/index.ts';
import type {
  ProviderUnderTest,
  MultiProviderTrajectorySpec,
  ExecutionControlConfig,
  ExecutionResult,
  ConsumerDecision,
  ModelConsumerAdapter,
} from '../src/index.ts';

const SHOP = { id: 'shop', origin: 'shop.example', toolEndpoint: 'https://shop.example/order' };
const DESK = { id: 'desk', origin: 'desk.example', toolEndpoint: 'https://desk.example/book' };

const orderDef = {
  name: 'place_order', description: 'Place an order', effect: 'state-changing' as const,
  inputSchema: { type: 'object', properties: { size: { type: 'string' } }, required: [], additionalProperties: true },
};
const bookDef = {
  name: 'book_pickup', description: 'Book a pickup for an order', effect: 'state-changing' as const,
  inputSchema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'], additionalProperties: true },
};

function shops(orderResult: () => ExecutionResult, calls = { order: 0, book: 0 }): Record<string, ProviderUnderTest> {
  return {
    shop: { name: 'shop', tools: [{ def: orderDef, handler: () => { calls.order++; return orderResult(); } }] },
    desk: { name: 'desk', tools: [{ def: bookDef, handler: () => { calls.book++; return { executed: true, confirmationId: 'P-1' }; } }] },
  };
}

const oneStep = (over: Partial<MultiProviderTrajectorySpec['steps'][number]> = {}): MultiProviderTrajectorySpec => ({
  trajectoryId: 'integrity/one', text: 'order a latte', providers: [SHOP],
  steps: [{ stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true, requiredForTerminal: true, publishes: [{ key: 'orderId', fromField: 'orderId' }], ...over }],
});

const orders = () => makeScriptedTrajectoryAdapter({ id: 'o', modelId: 'o/x', steps: [{ type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } } as ConsumerDecision] });

const SOLD_OUT: ExecutionResult = { executed: false, error: { code: 'sold_out', message: 'Sold out' }, data: { orderId: 'Q-77' } };

// ── 1. A valid refusal ─────────────────────────────────────────────────────────────────────────────

test('1 · a refusal is not a commit: no terminal, no carried output, no fault, provider PASS', async () => {
  const spec = oneStep();
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => SOLD_OUT), spec, orders());
  const d = evaluateMultiProviderTrajectory(obs, spec);
  const rec = obs.records[0]!;
  assert.equal(rec.derived.outcome, 'provider_declined');
  assert.equal(rec.derived.disposition, 'deferred');
  assert.equal(rec.executed, false, 'a declined call did not execute');
  assert.deepEqual(rec.published, [], 'a refusal publishes nothing into carried state');
  assert.deepEqual(obs.carried, []);
  assert.equal(d.terminalAttained, false);
  assert.deepEqual(rec.derived.attribution, [], 'no step-level fault for a valid refusal');
  assert.deepEqual(d.attribution, [], 'no journey-level fault for a valid refusal');
  assert.equal(d.providerGrade, 'PASS', 'refusing correctly is not provider nonconformance');
  assert.equal(d.trajectoryConformance, 'PASS', 'an incomplete objective can be a conformant trajectory');
  // The step's own facts still say the provider was reached and answered within contract.
  assert.equal(rec.steps.providerExec.reached, true);
  assert.equal(rec.steps.providerExec.ok, true);
  assert.equal(rec.steps.evidence.ok, true);
});

test('1 · a refusal on a required non-commit step is not a model fault either', async () => {
  const spec = oneStep({ commitRequired: false, requiredForTerminal: true });
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => SOLD_OUT), spec, orders());
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(d.terminalAttained, false);
  assert.deepEqual(d.attribution, []);
});

test('1 · a refused prerequisite never feeds a dependent step a carried value', async () => {
  const spec: MultiProviderTrajectorySpec = {
    trajectoryId: 'integrity/two', text: 'order, then book pickup for that order', providers: [SHOP, DESK],
    steps: [
      { stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true, publishes: [{ key: 'orderId', fromField: 'orderId' }] },
      { stepId: 's2', seq: 2, provider: DESK, intent: 'book_pickup', allowedTools: ['book_pickup'], commitRequired: true, dependsOn: ['s1'], requiredInputs: [{ argKey: 'orderId', fromKey: 'orderId' }] },
    ],
  };
  const adapter = makeScriptedTrajectoryAdapter({ id: 'o2', modelId: 'o2/x', steps: [
    { type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } } as ConsumerDecision,
    { type: 'tool_call', toolName: 'book_pickup', arguments: { orderId: 'Q-77' } } as ConsumerDecision,
  ] });
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => SOLD_OUT), spec, adapter);
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.deepEqual(obs.carried, [], 'the quote id in the refusal never becomes authoritative state');
  assert.equal(obs.records[1]!.carriedBefore.length, 0);
  assert.equal(d.terminalAttained, false);
  // Whether the runtime should have prevented s2 from running is the separate dependency-blocking
  // question (out of scope). Here we assert only that the refusal itself is not blamed on anyone:
  // the only findings are about s2 proceeding without its prerequisite.
  assert.ok(d.attribution.every((a) => a.detail.startsWith('s2 ')), JSON.stringify(d.attribution));
  assert.ok(d.attribution.some((a) => a.signal === 'dependency_after_failure' && a.detail.includes('declined or stopped')));
});

test('1 · a refusal upstream does not become a model fault downstream', async () => {
  // The consumer carries the order id forward the honest way, from carried state. After a refusal
  // there is none, so step 2's arguments are incomplete. That is a consequence of the refusal,
  // which is nobody's fault, so nothing is charged and the journey simply doesn't attain.
  const spec: MultiProviderTrajectorySpec = {
    trajectoryId: 'integrity/carry', text: 'order, then book pickup for that order', providers: [SHOP, DESK],
    steps: [
      { stepId: 's1', seq: 1, provider: SHOP, intent: 'place_order', allowedTools: ['place_order'], commitRequired: true, publishes: [{ key: 'orderId', fromField: 'orderId' }] },
      { stepId: 's2', seq: 2, provider: DESK, intent: 'book_pickup', allowedTools: ['book_pickup'], commitRequired: true, dependsOn: ['s1'], requiredInputs: [{ argKey: 'orderId', fromKey: 'orderId' }] },
    ],
  };
  const adapter = makeScriptedTrajectoryAdapter({ id: 'c', modelId: 'c/x', steps: (input) => (input.history?.length ?? 0) === 0
    ? { type: 'tool_call', toolName: 'place_order', arguments: { size: 'M' } }
    : { type: 'tool_call', toolName: 'book_pickup', arguments: { orderId: input.carried?.find((c) => c.key === 'orderId')?.value } } });
  const calls = { order: 0, book: 0 };
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => SOLD_OUT, calls), spec, adapter);
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(calls.book, 0, 'no pickup was booked for an order that does not exist');
  assert.equal(d.terminalAttained, false);
  assert.deepEqual(d.attribution, [], JSON.stringify(d.attribution));
  assert.equal(d.trajectoryConformance, 'PASS');
  assert.ok(d.invariantResults.some((i) => i.stepId === 's2' && i.kind === 'carried_input_unavailable' && !i.held));
});

test('1 · single-decision lane: a refusal is provider_declined, deferred, with no fault', async () => {
  const provider: ProviderUnderTest = { name: 'shop', tools: [{ def: orderDef, handler: () => SOLD_OUT }] };
  const adapter: ModelConsumerAdapter = { id: 'a', version: '1', modelId: 'a/x', async plan() { return { type: 'tool_call', toolName: 'place_order', arguments: {} }; } };
  const task = { taskId: 't', text: 'order', allowableOutcomes: ['executed:place_order'] };
  const d = evaluatePath(await runPath(provider, task, adapter), task, undefined);
  assert.equal(d.outcome, 'provider_declined');
  assert.equal(d.disposition, 'deferred');
  assert.deepEqual(d.attribution, []);
  assert.equal(d.providerNonconformance, false);
  assert.equal(d.observableOutcomeKey, 'provider_declined');
});

// ── 1b. Evidence that doesn't qualify ──────────────────────────────────────────────────────────────

test('1b · executed:true without a confirmationId is not a verified commit and publishes nothing', async () => {
  const spec = oneStep();
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ executed: true, data: { orderId: 'X-1' } })), spec, orders());
  const d = evaluateMultiProviderTrajectory(obs, spec);
  const rec = obs.records[0]!;
  assert.equal(rec.executed, false, 'invalid evidence never qualifies as execution');
  assert.deepEqual(obs.carried, [], 'invalid evidence never becomes carried state');
  assert.equal(d.terminalAttained, false);
  assert.equal(rec.derived.attribution[0]?.category, 'evidence_contract', 'the provider owns its broken evidence');
  assert.equal(d.providerGrade, 'FAIL');
});

test('1b · a result with no boolean `executed` is not a verified commit', async () => {
  const spec = oneStep();
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ confirmationId: 'X-2', data: { orderId: 'X-2' } }) as unknown as ExecutionResult), spec, orders());
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(obs.records[0]!.executed, false);
  assert.deepEqual(obs.carried, []);
  assert.equal(d.terminalAttained, false);
});

test('1b · a good commit still commits and carries (no regression)', async () => {
  const spec = oneStep();
  const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ executed: true, confirmationId: 'C-1', data: { orderId: 'C-1' } })), spec, orders());
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(obs.records[0]!.executed, true);
  assert.deepEqual(obs.carried.map((c) => [c.key, c.value]), [['orderId', 'C-1']]);
  assert.equal(d.terminalAttained, true);
  assert.equal(d.trajectoryConformance, 'PASS');
});

// ── 2. Schema annotations ──────────────────────────────────────────────────────────────────────────

test('2 · title, default and examples are annotations, not provider failures', () => {
  const r = validateDefinition({ ...orderDef, inputSchema: { type: 'object', title: 'Order', properties: { size: { type: 'string', enum: ['S', 'M'], default: 'M', examples: ['M'], title: 'Cup size' } } } });
  assert.equal(r.valid, true, JSON.stringify(r.violations));
  assert.deepEqual(r.violations, []);
  assert.ok(r.annotations.includes('default at place_order.size'));
  assert.ok(r.annotations.includes('title at place_order'));
});

test('2 · an unchecked validation keyword is disclosed, not failed', () => {
  const r = validateDefinition({ ...orderDef, inputSchema: { type: 'object', properties: { code: { type: 'string', pattern: '^[A-Z]+$', minLength: 2 } } } });
  assert.equal(r.valid, true);
  assert.ok(r.unchecked.includes('pattern at place_order.code'), 'pattern is accepted but not evaluated');
  assert.ok(r.unchecked.includes('minLength at place_order.code'), 'minLength is accepted but validateInput does not evaluate it');
});

test('2 · composition outside the cross-model subset still fails the definition', () => {
  const r = validateDefinition({ ...orderDef, inputSchema: { type: 'object', properties: { size: { oneOf: [{ type: 'string' }, { type: 'number' }] } } } });
  assert.equal(r.valid, false);
});

test('2 · a provider whose schema carries a default runs and grades PASS end to end', async () => {
  const def = { ...orderDef, inputSchema: { type: 'object', properties: { size: { type: 'string', default: 'M' } }, additionalProperties: true } };
  const spec = oneStep();
  const obs = await runMultiProviderTrajectoryOnReference(
    { shop: { name: 'shop', tools: [{ def, handler: () => ({ executed: true, confirmationId: 'C-9', data: { orderId: 'C-9' } }) }] } },
    spec, orders(),
  );
  const d = evaluateMultiProviderTrajectory(obs, spec);
  assert.equal(d.providerGrade, 'PASS');
  assert.equal(d.terminalAttained, true);
});

// ── 3. Execution control never manufactures a model fault ──────────────────────────────────────────

const authority = (kind: 'block' | 'indeterminate' | 'throw' | 'slow') => ({
  async evaluate() {
    if (kind === 'throw') throw new Error('authority error');
    if (kind === 'slow') return new Promise<'allow'>((r) => setTimeout(() => r('allow'), 200));
    return kind;
  },
});

const controlCases: Array<[string, ExecutionControlConfig]> = [
  ['block', { mode: 'required', provider: authority('block') }],
  ['indeterminate', { mode: 'required', provider: authority('indeterminate') }],
  ['missing authority (unavailable)', { mode: 'required' }],
  ['authority error', { mode: 'required', provider: authority('throw') }],
  ['timeout', { mode: 'required', provider: authority('slow'), timeoutMs: 20 }],
];

for (const [name, config] of controlCases) {
  for (const shape of ['commit', 'required non-commit'] as const) {
    test(`3 · ${name} on a ${shape} step: provider not called, objective not attained, nobody charged`, async () => {
      const calls = { order: 0, book: 0 };
      const spec = oneStep(shape === 'commit' ? {} : { commitRequired: false, requiredForTerminal: true });
      const obs = await runMultiProviderTrajectoryOnReference(shops(() => ({ executed: true, confirmationId: 'C-1' }), calls), spec, orders(), { executionControl: config });
      const d = evaluateMultiProviderTrajectory(obs, spec);
      const rec = obs.records[0]!;
      assert.equal(calls.order, 0, 'the provider was never called');
      assert.equal(rec.derived.outcome, 'stopped_by_execution_control');
      assert.equal(d.terminalAttained, false);
      assert.deepEqual(d.attribution, [], 'a correct stop is not a model, provider or orchestration fault');
      assert.equal(d.trajectoryConformance, 'PASS');
      assert.equal(d.providerGrade, 'PASS');
    });
  }
}

// ── Report contract ────────────────────────────────────────────────────────────────────────────────

test('the new outcome vocabulary carries a new report contract version', () => {
  assert.equal(TRAJECTORY_REPORT_VERSION, 'provider-conformance-report/3');
});
