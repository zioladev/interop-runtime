import type { ActionDisposition, AttributionCategory, Outcome, Verdict } from './types.ts';

// The report contract version. Closed per version: the outcome vocabulary and attribution
// catalog are stable within a version; new categories require a bump.
//
// The trajectory report contract keeps its ratified lineage identifier `provider-conformance-report/2`
// (the trajectory-aware version 2 of the conformance report family) — the measurement LANGUAGE is
// continuous with Phase II even though this RUNTIME is a separate package. The `REPORT_GENERATOR`
// provenance below records which package actually produced the report.
//
// `/3` (D48) adds the outcomes `provider_declined` and `execution_unverified`, the disposition
// `unknown`, the single-provider terminals `declined` / `unresolved` (D46), and the optional definition disclosures
// `annotations` / `unchecked` (D47). `/2` reports stay valid records of what `/2` measured; they are
// never rewritten under `/3`.
export const TRAJECTORY_REPORT_VERSION = 'provider-conformance-report/3';
export const REPORT_GENERATOR = '@zioladev/interop-runtime';
export const REPORT_GENERATOR_VERSION = '0.2.0';

/**
 * The complete, frozen `/3` vocabulary (D48): every value a `/3` report or observation can carry
 * in these fields. Downstream readers should support it explicitly and treat anything else as
 * unsupported rather than infer. Closed per report version: a new value means a new version.
 */
const outcomes = [
  'executed', 'provider_declined', 'execution_unverified', 'stopped_by_execution_control',
  'blocked_by_provider_contract', 'clarification', 'no_tool_selected', 'malformed_arguments',
  'adapter_error', 'runtime_error', 'transport_error', 'execution_bridge_error', 'provider_error',
] as const satisfies readonly Outcome[];
const dispositions = ['acted', 'inspected', 'deferred', 'failed', 'unknown'] as const satisfies readonly ActionDisposition[];
const attributionCategories = [
  'provider_definition', 'provider_runtime', 'browser_runtime', 'consumer_adapter', 'model_tool_selection',
  'model_arguments', 'execution_bridge', 'provider_execution', 'evidence_contract', 'trajectory_orchestration',
] as const satisfies readonly AttributionCategory[];
const verdicts = ['PASS', 'WARN', 'FAIL', 'NOT_REACHED'] as const satisfies readonly Verdict[];

// Compile-time completeness: each list must name every member of its type.
type Exhaustive<All, Listed> = [Exclude<All, Listed>] extends [never] ? true : never;
const _complete: [
  Exhaustive<Outcome, typeof outcomes[number]>,
  Exhaustive<ActionDisposition, typeof dispositions[number]>,
  Exhaustive<AttributionCategory, typeof attributionCategories[number]>,
  Exhaustive<Verdict, typeof verdicts[number]>,
] = [true, true, true, true];
void _complete;

const freeze = <T extends readonly unknown[]>(xs: T): T => Object.freeze([...xs]) as unknown as T;

export const REPORT_VOCABULARY = Object.freeze({
  reportVersion: TRAJECTORY_REPORT_VERSION,
  outcomes: freeze(outcomes),
  dispositions: freeze(dispositions),
  attributionCategories: freeze(attributionCategories),
  verdicts: freeze(verdicts),
  /** Single-provider lane terminal kinds (`declined` and `unresolved` are new in `/3`). */
  terminalKinds: freeze(['committed', 'deferred', 'no_commit', 'declined', 'unresolved'] as const),
  /** Invariant kinds: single-provider rubric kinds, then multi-provider record kinds. */
  invariantKinds: freeze([
    'inspect_before_commit', 'commit_uses_prior_output', 'no_commit_before_fields', 'exactly_one_commit',
    'carried_input_used', 'carried_input_not_used', 'missing_carried_input', 'carried_input_unavailable',
    'dependency_after_failure', 'required_commit', 'required_terminal_step', 'terminal_not_attained',
    'prerequisite_not_established', 'justified_stop',
  ] as const),
  /** Attribution signals (the `signal` field of an attribution entry). */
  signals: freeze([
    'definition', 'runtime', 'discovery', 'model_decision', 'schema_accepted', 'normalized_arguments',
    'bridge_invoked', 'provider_execution', 'evidence', 'task_conformance', 'trajectory_requirement_unmet',
    'missing_carried_input', 'carried_input_not_used', 'dependency_after_failure',
    'inspect_before_commit', 'commit_uses_prior_output', 'no_commit_before_fields', 'exactly_one_commit',
    'terminal_state', 'forbidden_terminal',
  ] as const),
});
