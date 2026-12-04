# Configuring reusable activity operations

The operation declaration defines its executable, confinement and argument tokens
once. Parameters have explicit types and optional defaults. Component
`operationParameters` overrides those defaults; a configured use in an activity's
`operations` list overrides component values. Scalar and array values replace
earlier values. An explicit empty array stays empty.

An argument token is `{ parameter: <name> }`. A string array expands into argv
entries; a scalar becomes one argument. Literal strings stay literal. No shell or
expression evaluator participates. `{ context: owner }` remains a host-owned
identity value and cannot be replaced through parameter configuration. Model tool
calls select their captured operation; this implementation introduces no
model-supplied configuration override.

For example, one test operation can declare a `selectors` string-array parameter,
defaulting to `[]`, and place its token after the test command's existing arguments.
An activity can configure that use as:

```yaml
operations:
- operation: tests
  parameters:
    selectors: [--tag, regression]
verification:
- tests
```

The shared test runner supports repeated `--tag <tag>` and `--level <level>`
selectors, literal `--path <file-or-directory>` selection and explicit
`--native true|false`; see
[test selection](../../../docs/foundation/quality.md). The command's own documented
selector syntax determines which values to supply.
The resolved request shows actual argv, parameter values and their authored sources.
Execution uses that same resolver and includes resolved parameters in check-input
identity. Unknown keys, unresolved tokens and incorrect types are errors rather
than silently ignored configuration.

`verification` names mapped check commands that must pass before this activity can
complete, even when an agent omits a call. A model cannot relabel those checks as
expected failures. Declare only checks that must be green at that point: Testing
may separately observe an intended failing regression, while Implementation must
establish the passing result. Missing suites do not waive other applicable checks.
Assembled acceptance remains independent of activity completion.

Actual catalog changes still require their exact architecture approval before
adoption. The [efficiency checklist](../../../docs/plans/efficiency-foundation.md)
tracks integration, test selectors, live architecture adoption and qualification.

## Disposable PostgreSQL declaration (#821)

This declaration supports the [required-check objective](../../../.arc/objectives/verification/activity/complete-required-checks-on-admitted-capacity.md).
Its consumers are Architecture's resolver and the downstream owners implementing
trusted check execution. The canonical parameter is `disposable-postgresql`:
[owner-tests](../../../.arc/architecture/operations/owner-tests.yaml) declares
`type: boolean` with `default: false`. Each existing `owner-tests` binding in
Testing and Implementation for [Coordination](../../../.arc/architecture/components/coordination.yaml)
and [Host](../../../.arc/architecture/components/host-app.yaml) sets it to `true`.
All four bindings use that exact lowercase hyphenated identifier.

This uses the typed default/component/activity precedence above. Preserve
selectors independently, including distinct selections and explicit empty arrays.
Preserve every existing binding field, verification reference, command argument
and `network: false`. The boolean is resolved declaration data, not an added argv
token, top-level environment field, parser extension or invocation-controlled
grant. Preserve the owner-code check against the operation's exact validated
declaration; a name or partially matching declaration cannot authorize execution.

### Exact approval and application

The Host retained complete original and proposed contents in proposal
`ef20bb26a00bd6ac410dd11beb6ebb0b39de8e730cf8904968bf8e8f0dc385a7`,
baseline `866695a02f58a800915029aa8eb84f87b95ebd53`.
Its review artifact is `378-61-architecture-proposal.md`; the recorded human
approval is `380-2-clarification.json` in the same task evidence.
Original SHA-256 preimages, in operation/Coordination/Host order, are:

- `9c87b112f3b18c215070adf4b1ffa48fc599c8525ca0d0c8450f3ca6e9f903f6`
- `65c10ae2986cfa832b8c09c298a9c6a5ba47609e253862472363dd4b550dfabd`
- `5c8071993f940bb8f455a78850f8b5d6857544965eefd190069cc0b23dce835c`

The task's `380-1-run-timeline.jsonl` records the decision at sequence 593430,
the three exact Host writes at 593431–593433, and their checkpoint
`8cdc28da5500583a8fe9fd3d698b5aaa103b52cb` at 593435. These retained artifacts
are under task evidence identity
`7058d251fd3e59d28ccebe6f627098441ebd7aef719db1ae1c8ba0cc17e9cd76`;
the complete proposal remains the canonical byte record.

Application is distinct from executable availability and adoption under
[ARC-24, ARC-25 and ARC-29](../contract.md#acceptance-scenarios).
A valid declaration cannot enable fixture execution before trusted implementation
and adoption validation succeed. Pending prerequisites retain the same receipt;
do not reinterpret an unavailable fixture as behavioral red or passing evidence.
Changed proposal bytes or baseline require the existing exact-review route.
Validated adoption rechecks pending work and affected evidence while preserving
original acceptance and historical activation authority.

### Required public evidence

Later Testing and Implementation must establish intended red and corrected green
through public consumers for boolean default/override resolution, identical
effective operation identity across inspection, direct invocation and automatic
completion, distinct validated selectors, invalid keys/types and explicit empty
selections. Applicable owner checks remain required. Declaration/compiler
validation alone proves neither confined fixture execution nor live behavior.
The Host retains assembled verification, independent assessment and staging
delivery; this documentation records intent and the applied declaration only.
