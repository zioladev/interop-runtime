# Changelog

## 0.2.0 — 2026-12-28

The same observation can grade differently from 0.1.x, so this is a minor bump and the report
contract moves to `provider-conformance-report/3` (D48). Saved `/2` reports are left as they are.

### Added

- **`checkExecutionEvidence(effect, result)`**, the one evidence validator. The runtime already ran
  this rule on every provider result; it is now exported so a consumer that re-derives a judgment
  from a capture (the cli, Qualify) calls the same rule instead of trusting the capture's own
  `evidence.ok`. It never throws on untrusted input (a non-object fails), and any effect other than
  `read` is checked as state-changing.

### Fixed

- **A root array's item type and enum are disclosed as unchecked.** They sit at the same depth as a
  direct property of the root object, so they were reported as enforced, but `validateInput` only
  checks the direct properties of an object argument and never looks inside an array.
- **Replaying a capture no longer trusts its stored evidence verdict.** `evaluatePath`, and so
  `evaluateCase` and every trajectory evaluation built on it, now runs `checkExecutionEvidence` on
  the stored result before it believes `evidence.ok`. Six invalid results carrying a stale
  `ok: true` (a missing, null, numeric or whitespace confirmation id, a non-boolean `executed`, a
  result that is not an object) used to score executed with evidence PASS; they now fail the
  evidence contract. A stored `ok: false` is never upgraded. Valid results replay unchanged.
- **A refused order no longer scores as a success.** A provider answering `executed: false` used to
  be recorded as executed: the journey attained its terminal state, graded PASS, and the refusal's
  data (a quote id, say) was published into carried state for later steps to use. It now derives
  the new outcome `provider_declined`, commits nothing, publishes nothing and charges no one (D46).
- **Invalid evidence no longer counts as a commit.** A state-changing result without a
  `confirmationId`, or without a boolean `executed`, still graded the provider `evidence_contract`
  FAIL but also satisfied the commit predicate and published carried values. It now does neither.
- **The single-provider lane grades refusals and evidence the same way.** `runTrajectory` still
  counted a refusal or a missing `confirmationId` as a commit. It now ends `declined` (or
  `unresolved`), and a terminal the final step owns is not also charged to orchestration.
- **Unverified outcomes stay unverified.** A reached step whose evidence was never checked, or has
  no result, used to grade `executed` with evidence PASS. It is now `execution_unverified`
  (disposition `unknown`), charged to no one.
- **An unverified outcome is never charged to anyone.** At journey level it was still charged to the
  model. Reports now say "(no verified execution)" instead of "(no execution)".
- **A confirmation id must be a non-empty string.** `null`, `42` or a blank string granted a verified
  commit; each is now an `evidence_contract` violation.
- **Schema annotations no longer fail the provider.** `title`, `default` and `examples` graded the
  whole provider definition FAIL. They are now reported as `annotations`; validation keywords the
  runtime doesn't evaluate are reported as `unchecked` (D47).
- **A correct execution-control stop is no longer charged to the model.** Every fail-closed stop
  (block, indeterminate, missing authority, authority error, timeout) was recorded correctly at step
  level but charged `model_tool_selection` at journey level, against D45. It is now charged to no one.

### Changed

- A later step whose required carried input was never produced, because its producer was declined,
  stopped or failed, records `carried_input_unavailable` and `prerequisite_not_established` instead
  of an orchestration fault. An argument fault is set aside only when every rejected field is the
  missing carried argument; an independently invalid argument is still the model's. A clarification
  or no-action on such a step is recorded as a `justified_stop`, not a model fault.
- Nested property and item types, the root type and union types are listed as `unchecked`,
  because `validateInput` does not check them.
- `definition` in `StepResults` may carry `annotations` and `unchecked`.
- Both reports serialize the definition disclosures: `provider.definition` (single-provider) and
  `trajectories[].definitions` (multi-provider).
- New exports: `VALIDATION_COVERAGE`, `REPORT_VOCABULARY` (the frozen `/3` vocabulary), type
  `DefinitionReport`.

### Not changed

- The runtime still scores a dependent step that runs after an unestablished prerequisite; it does
  not prevent it. Whether it should is a separate design question.

### Downstream

- `@zioladev/interop-conformance` 0.3.0 reads `/3` reports; 0.2.0 reads only `/2` and refuses `/3`.
- `@zioladev/cli` 0.4.0 and `@zioladev/provider-conformance` 0.2.0 carry the same refusal and evidence
  corrections. `@zioladev/cli` 0.2.0 and 0.3.0 and `@zioladev/provider-conformance` 0.1.0 do not.
