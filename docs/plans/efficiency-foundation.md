# Efficiency foundation for continuous refinement

> **Historical snapshot.** This checklist records the efficiency foundation at
> staging `0ea0b179` on 2026-11-20. It is not current catalog or contract state.
> Its typed operation-declaration and parameter model was retired by Issue 842
> (#854); current activity grants are shell command prefixes and shared groups,
> Data relations, service bindings, environment and verification commands.
> Current boundaries are in the
> [Architecture contract obligations](../../packages/architecture/contract.md#obligations),
> [Shell contract](../../packages/shell/contract.md),
> [Data contract](../../packages/data/contract.md) and reusable scripts under
> `.arc/architecture/scripts`. Current work is tracked in
> [recovery](recovery.md) and the
> [Architect performance baseline](architect-performance.md).

Status: implementation checklist requested by the architect on 2026-11-19.
The architect approved exact amendment `cb6a431032a9` and delegated application and
implementation. Its contract and registry bytes have been applied and verified
against the manifest. This document records
engineering work, not a hand-authored Director plan or delivered capability.

## Position at the 2026-11-20 snapshot and next work

Updated 2026-11-20 against staging `0ea0b179`. Completed boxes describe the
specific capability and linked evidence below, not completion of the entire
efficiency batch. Unchecked items may have partial implementation; the remaining
behavior or proof is stated explicitly. Subsequent staging deliveries include
#686 (the #668 delivery PR), #854 (scoped Bash, Data and Service grants), #849
(execution phase, timing and cost analysis), 0.4.0 and #862/#863. Three-round
qualification remains **0/3**, and verified monetary pricing remains unknown.

| Area                        | Verified delivery                                                                                                                                                                                                                 | Still outstanding                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retained quality work       | [PR #665](https://github.com/fractalsynapse/arcnexus/pull/665) reconciled the exact approved guide batch and delivered the reduced confined owner-check implementation.                                                           | The old interrupted #638 attempt remains historical evidence; its failed attempt is not a successful run.                                               |
| Architecture and operations | [PR #640](https://github.com/fractalsynapse/arcnexus/pull/640) delivered typed operation overrides, activity verification, approved adoption boundaries and observable execution.                                                 | Merge/provenance and runtime-adoption mechanisms were later contracted and implemented; qualified same-run live adoption remains unproven. The typed operation model was superseded by Issue 842 (#854).                                                     |
| Acting context              | [PR #664](https://github.com/fractalsynapse/arcnexus/pull/664) delivered the source-linked component index; [PR #667](https://github.com/fractalsynapse/arcnexus/pull/667) preserved originating findings through nested repairs. | At this snapshot all 18 purposes, 94 model activities and one host procedure were approved by the architect and merged in #673. The catalog now has 32 components, 202 activities (201 model and 1 host-only) and 11 roles. Live behavioral acceptance remains open. |
| Timeline and measurements   | Complete provider/MCP artifacts, ordered live human/JSONL observations and time/token accounting are operating through the existing journal.                                                                                      | Execution economics (#849) now delivers phase, timing, supplier and check analysis. Verified monetary pricing and subsequent refinement consuming those findings remain open.                                    |
| Continuous refinement       | All fourteen #668 milestones passed self-review in run 112, and the assembled checks passed. PR #683 delivered all 34 approved Sol profile mappings across 18 components and the preceding checklist update.                                          | Independent review could not start because historical artifact paths were repeated inline. #684 repairs that boundary through the existing file index. Staging delivery later landed through #686 (the #668 delivery PR); three production rounds remain unproved, **0/3**.                                              |

At this snapshot, the latest completed delivery was
[PR #683](https://github.com/fractalsynapse/arcnexus/pull/683)
applied the approved Sol profile experiment at `0ea0b179`, with Development and
Staging CI passing. Run 112 resumed the same goal, issue and checkpoints, accepted
all fourteen milestones and passed assembled checks. Its independent Reviewer
could not start: the actual Codex transport rejected the initial request containing
the complete historical artifact path list inline. The named bootstrap correction
in [#684](https://github.com/fractalsynapse/arcnexus/issues/684) reuses Execution's
existing complete evidence-file index for assessment and citation repair.
No #668 delivery PR existed at this checkpoint; #686 later delivered the #668
staging candidate. Qualification remains **0/3**.
No operator candidate edits, database repair or bypassed checks occurred.

The architect reviewed the complete rewrite and explicitly approved merging #673
and proceeding with testing. The earlier D review stop is satisfied. At this
snapshot, all 18 purposes, 94 model activity procedures, the host-only Delivery
procedure and all ten roles were accepted in staging; the current catalog has 32
components, 202 activities (201 model and 1 host-only) and 11 roles. The existing
single request string remains unchanged. Authoring and guide delivery were
complete; useful agent behavior, remaining command and data capabilities and
three-round live qualification still need observed evidence.

[PR #673](https://github.com/fractalsynapse/arcnexus/pull/673) merged at
`ffed7c41a9fde0008b807a0d99dc4e6a48f878e7`. Its exact-head
[Development CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44714117574)
and [Staging CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44715213130)
passed. Run 102 resumed the exact #668 goal through the existing installed runtime
(code source `05a87607`, unchanged by the documentation merge), with accepted
source `ffed7c41`. Its actual native request includes the rewritten Workflow
purpose, activity, role and Agent protocol. It resumed directly at Workflow
Implementation without another Director invocation, reusing issue #668 and the
secured checkpoint. This is initial recovery evidence, not a completed delivery.

Repository housekeeping proceeds separately: reconcile delivered staging work with
main and retire only issues whose scope is complete or explicitly superseded.
Keep incomplete prompt work, refinement and qualification open. Production actions
retain the [maintainer boundary](../../packages/release/contract.md).

[PR #671](https://github.com/fractalsynapse/arcnexus/pull/671) integrated the verified
staging baseline into main at `2b332637`, under the maintainer's explicitly recorded
waiver of the maintainer-only merge rule for this unreleased development work.
[Production CI on the merge commit](https://github.com/fractalsynapse/arcnexus/actions/runs/44699853229)
passed. No tag or release was created. The audit reduced 72 open work issues to six:
#600 (retained parity coverage), #615 (full refinement acceptance), #628 (integrated
writer proof), #634 (offline profile/category validation), #668 (the retained held
implementation) and #669 (this checklist delivery). Superseded interrupted attempts
were retired without changing their failed observations into successes. The unique
parity fixtures in draft #601 remain retained for D.

Continue the [self-development qualification](self-development-mvp.md). The end
condition remains three consecutive successful live Plan → Architect → Run rounds
with useful approved refinement and staging delivery. Main and releases remain
separate. This checklist supersedes continuing the retained delivery against its
known missing capabilities; retain its checkpoints and failed observations.

### Reconciled implementation and deferred qualification

- Historical: [#634](https://github.com/fractalsynapse/arcnexus/issues/634) used
  the shared operation category check during offline specification validation
  under the retired operation model. `operationCategories` is now rejected by the
  catalog schema, and only shell verification applicability remains. The original
  regression rejected a model activity's mismatch with the profile, operation,
  category and activity in the diagnostic, then accepted the corrected mapping
  alongside a host-only activity. Both validation paths required an actual
  list of categories.
- [#674](https://github.com/fractalsynapse/arcnexus/issues/674) projects the
  originating supplier request once when the scheduled request carries the
  same finding. The request regression follows the journal through a supplier
  rewind and caller resumption, with the source finding, evidence paths, current
  diagnostic, complete reply and checked edit receipt retained. Replaying run
  102's saved request reduced it from 236,652 to 181,647 bytes with all 220 links
  still in the supplier request. The replay used no model call and gives no new
  inference time or token measurement.
- [#680](https://github.com/fractalsynapse/arcnexus/issues/680) landed with
  [#682](https://github.com/fractalsynapse/arcnexus/pull/682). Run 107 held after
  the steward acknowledged unfinished foreign work. In run 111, Coordination
  and CLI explicitly requested suppliers and CLI later completed implementation.
  That run was interrupted during subsequent review repairs. Run 114 finished
  the retained refinement implementation and verified
  [#686](https://github.com/fractalsynapse/arcnexus/pull/686) on staging.

The retired checkpoint variants are retained as evidence. Their product
capabilities are represented by bounded Director revisions
([#624](https://github.com/fractalsynapse/arcnexus/pull/624)), caller-level MCP
recovery ([#626](https://github.com/fractalsynapse/arcnexus/pull/626)), approved
Architect adoption ([#635](https://github.com/fractalsynapse/arcnexus/pull/635)
and [#640](https://github.com/fractalsynapse/arcnexus/pull/640)), confined owner
checks ([#665](https://github.com/fractalsynapse/arcnexus/pull/665)), and
inspection and native activation parity
([#694](https://github.com/fractalsynapse/arcnexus/pull/694)). The delivered web
frame, project and capacity-provider controls, Plan, Architect, and ownership
audit supersede the earlier preview components and competing audit drafts.

The architect deferred the three consecutive live refinement rounds under
[#615](https://github.com/fractalsynapse/arcnexus/issues/615). That acceptance
still requires useful staging delivery, checkpoint and receipt recovery without
duplicate writes or PRs, complete diagnostics and answers, and separate native,
hosted CI and live evidence. Execution-path changes restart the streak.

## Observed problem and desired behavior

At checklist creation, the retained quality-check prerequisite had not reached staging. Its latest
attempts, parent 95 and child 96, are inactive and ended at a named architecture
hold. The old activity map does not grant the checks needed to finish the new
check implementation. Repeating that invocation without changing this boundary
cannot resolve the hold. Existing local regressions and green bootstrap CI are
useful evidence, but are not qualification rounds.

The catalog at `2522d2ec46a6759e007b8be389829143be0fafcf` contains 18 components,
94 model activities and one host activity. Component purposes range from 46 to 91
characters. Activity instructions are generally a sentence, with a few additional
sentences for special actors. The request builder includes the complete purpose of
every other component in its index. Expanding purposes without correcting that
index would repeat every long purpose in every activation.

At checklist creation, Codex output was retained but execution accumulated process
output and decoded the final answer after completion. The foreground CLI forwarded
coarse progress without a complete structured live timeline. Research
reports and exact tool diagnostics must remain complete; reducing their content
is not the efficiency correction.

The corrected lifecycle loads one resolved architecture at admission and after
each accepted architecture update. Agents receive detailed, component-specific
operating instructions, the operations that can accomplish their work, and access
to the run's observations. Completion checks provide immediate feedback. A live
timeline makes cost, delays, handoffs, repairs and progress inspectable throughout
the run. Optimize successful outcomes and reliability using measured time, tokens
and profile-specific cost, without introducing quantitative budgets or caps.

## A. Establish the authority transition and simplify the retained work

Original execution order: settle A, expose the existing event stream and measurements from
E/F, implement B/C through that observable path, complete D and the remaining E/F
requirements, then perform G. The current sequencing instruction above now puts D
before any additional live test after the in-flight run. These are coherent
contributions to the existing lifecycle, not separate orchestration subsystems.
Do not continue a live run with a known invalid fixture, missing required command or
grant, unresolved authority transition or a result that its current evidence cannot support.

- [x] Read current contracts, catalog, production request builder, process adapter
      and CLI output path; enumerate every component and activity.
- [x] Confirm that the retained parent and child are inactive; do not launch an
      unchanged attempt while the known authority hold remains.
- [x] Preserve the final retained branch/checkpoint identities and complete failed
      evidence. Compare outstanding work with this checklist, rather than rebuilding
      already completed contributions or making historical repair a qualification gate.
      Run 96's local and remote `638-task` both end at
      `5f9710773f76967ef45b9fb2f048cf49deb8536f`. A verified Git bundle and terminal
      outcome receipt are retained in external application storage as
      `638-run96-terminal-checkpoint.bundle` and `638-run96-terminal-retention.json`.
- [x] Review and apply the [exact contract/registry amendment](../../packages/architecture/docs/proposals/README.md).
      Project PRJ-4, Architecture ARC-7/8/17/22 and Execution EX-18/25 currently freeze authority for the whole
      task. Replace that task-wide freeze with recorded adoption of approved model
      versions within the existing run. Align Workflow, Direction, Coordination,
      Verification, Agent and CLI references at the same time. Workflow stays proposed.
- [x] Include typed operation parameters (later superseded by Issue 842's scoped
      Bash, Data and Service grants), activity completion requirements and
      full event streaming in the same reviewed public-boundary amendment. Preserve
      ownership, exact guide approval, checked edits, independent review and cancellation.
- [x] Reconcile approved but unapplied quality batch `303689eed95a` with this
      amendment. Preserve its approval and prerequisite evidence. If its exact bytes or
      baseline must change, present that change explicitly rather than silently
      rebasing the approval or activating an unavailable handler.
- [x] Reduce the retained quality implementation to necessary file/test selection,
      observed checks and conservative evidence reuse. Unknown inputs cause a fresh
      check. Foundation is not a continuous dependency-analysis service. Remove
      superseded classifiers, duplicate check-selection policy and redundant wrappers.
- [x] Remove the incoming `qualityRuntime` warning-count override; reuse the
      existing semantic lint rule and the accepted-limits log. Do not reintroduce caps.
- [x] Record the named bootstrap capability and its removal/reuse ledger. Combine
      related fixes into coherent deliveries instead of repeated tiny PR/check cycles.

Evidence: [the approved reconciliation](../../packages/architecture/docs/proposals/quality-reconciliation.md)
records exact batch `bfb07a442468`, approved against staging `a9103ba7` and delivered
by #665 at `c36e7be5`. The reduced implementation uses declared selectors,
Team ownership, existing confined checks and conservative candidate-bound evidence
reuse. The warning-count override and speculative dependency classifiers were not
carried forward. The preserved `638-task` checkpoint and failed evidence remain
available; #665 replaces that implementation rather than claiming the interrupted
attempt completed.

Acceptance: approved commands and grants can become usable in the retained run at a
recorded boundary once their implementation is available. No candidate edit can
approve itself. There is one orchestration path, journal and project writer.

## B. Resolve and reload one integrated architecture

- [ ] Use Architecture's existing loader and shared request builder as the sole
      resolver. Compose project, component, role, activity, grants, profile,
      standards and approved host bindings into one validated model with source provenance.
- [ ] Specify merge rules once: recursively merge permitted object properties;
      scalar values and explicitly supplied arrays replace defaults. Empty arrays
      remain empty. Do not concatenate permissions or silently inherit activities.
      Ownership and authority remain explicit. File deletion is an explicit approved
      proposal action, not an accidental consequence of a missing value.
- [ ] Reload at every new run and after every successfully applied approved
      architecture update during a run. Use the accepted source and exact approval,
      never arbitrary candidate files as the source of new authority.
- [ ] Finish or cancel an in-flight activation before adoption. Validate the new
      model and handler availability, record the transition, and regenerate the next
      activity's context, Team view, MCP grants and completion checks together. An
      individual invocation retains its identity for reproducibility; the run advances.
- [ ] Revalidate pending work, retained checkpoints, ownership and affected check
      evidence under the new version. Preserve original acceptance and failed results.
      Retain unaffected evidence. Return incompatible changes to Architecture with an
      exact diagnostic; never continue with a partly updated model.
- [ ] Record any needed runtime adoption at the same safe boundary. Approved
      declarations alone do not load missing code or activate absent tools.
- [ ] Remove redundant frozen-catalog projections and raw whole-file ownership
      comparisons. Compare actual ownership through the canonical Team/model resolver.
- [ ] Test same-run addition of an implemented check, removal/change of a grant,
      changed ownership, explicit empty lists, rejected/stale approvals, restart during
      adoption, unavailable handlers and inspect/activation parity after reload.

Acceptance: a real approved architecture update changes what the next activity can
see and execute in the same logical run, without operator database repair or
retroactively changing the authority used for a completed activation.

Implemented bootstrap boundary: Execution now applies/adopts approved guides at its
existing workspace setup and activity checkpoint calls, with no added Workflow
hook, lock, store or recovery service. The committed candidate is captured through
the normal Git loader. Adoption retains exact approval, validates bindings and
handler/command availability, revalidates pending activities and checked owners,
and records the transition before switching the next request. Original engineering
and approval baselines remain separate from active authority. Complete answers are
reused across adoption. [The adoption reference](../../packages/execution/docs/architecture-adoption.md)
describes this implementation and its availability-versus-acceptance distinction.
Focused generic Git/SQLite regressions pass, including a real confined command.
The merge/provenance and runtime-adoption mechanisms are now contracted and
implemented; the live retained delivery and qualified same-run adoption remain
unproven.

## C. Parameterize operations and declare activity verification

**Historical (superseded by Issue 842, #854).** This section records the typed
operation-parameter model as proposed and delivered in 2026. Issue 842 replaced
the YAML operation declarations with scoped Bash, Data and Service grants and
reusable scripts under `.arc/architecture/scripts`; the catalog schema now
rejects `operationParameters` and `operationCategories`. The requirement that
activities declare their applicable verification survives as declared shell
verification commands. See the
[Architecture contract obligations](../../packages/architecture/contract.md#obligations),
[Shell contract](../../packages/shell/contract.md) and
[Data contract](../../packages/data/contract.md).

- [x] Extend the existing operation declaration with typed named parameters and
      defaults. Support relevant existing selectors, including owner, test tags and
      levels, paths and native-test selection, according to the actual command API.
- [x] Resolve defaults → explicit component overrides → explicit activity binding
      overrides. Preserve parameter provenance. Host-supplied identity values are
      authoritative; model-supplied values are accepted only where the declaration
      explicitly permits them. Missing/unknown parameters and invalid types name the
      precise binding and field in their diagnostics.
- [x] Interpolate declared values into executable arguments as data. Lists expand
      to argument lists; strings remain individual arguments. Reuse the current owner
      argument resolver. At the time, this model introduced no shell, expression
      language, script generator or separate operation engine; Issue 842 later
      replaced it with scoped Bash, Data and Service grants and
      `.arc/architecture/scripts`. Parameters did not rewrite executable,
      confinement, ownership or network policy outside their approved declaration.
- [x] Add an activity `verification` declaration referencing its resolved operation
      bindings. Define each operation and its parameter values once; the completion
      declaration refers to that binding instead of restating its command/configuration.
- [x] Make required applicable operations run before activity completion. Testing
      can establish an identified expected-red assertion; record that assertion and
      its cause, rather than treating any nonzero exit as an acceptable red. Later
      implementation and self-review require the affected passing observations.
- [x] Keep inapplicability explicit: no suite does not waive format/lint/types/build;
      disabled native tests do not establish a native pass. Host-required assembled
      checks remain mandatory and independent of local activity claims.
- [x] Include resolved parameters, declared relevant inputs, environment, architecture
      and runtime identity in recorded checks and evidence-reuse decisions. Do not
      infer reuse when relevant input coverage is unknown.
- [ ] Declare real Execution-owned native/provider operations through this same path.
      Demonstrate the real command, provider, confinement, request/result and diagnostics.
- [ ] Rewrite each component/activity's operation and verification bindings alongside
      its instructions. Ensure documentation/editing activities can produce valid
      formatted files, Testing can observe the intended red, Implementation can run
      its necessary checks, and self-review can inspect actual current results.
- [ ] Prove different components/activities reuse one operation with different test
      tags; also cover empty selections, nested cwd, array arguments, invalid overrides,
      literal metacharacters, mandatory failures, restart and changed-parameter cache misses.

Acceptance: a component can select its actual test strategy declaratively without
copying a command implementation or depending on Foundation to approve routine work.
Check failures return complete diagnostics to the responsible activity immediately.

The approved #665 mappings declare owner format/lint plus shared types/build for
Testing, and add passing owner tests for Implementation. Run 100 (#667) observed
the intended red, returned lint/type/build failures to their callers, reused
unchanged check observations, and reached independent acceptance and staging.
At this snapshot, the real native/provider operation declarations and guide
review/adoption remained open. The complete per-activity authoring proposal was in
draft #673 (merged at `ffed7c41`); existing integration tests do not establish
improved behavior under those proposed prompts.

## D. Rewrite component purposes and every activity prompt

Use the [prompt practices and authoring template](../../packages/architecture/docs/prompt-practices.md)
(historical; current authoring standards are in `.arc/architecture/standards` and
the [Architecture contract](../../packages/architecture/contract.md)).
The architect requested substantial prose with targets of at least 4K tokens per
component purpose and 6K per model activity's instructions. Record these as human
authoring targets; do not turn them into runtime rejection, truncation or padding.
Measure authored and resolved text with the identified tokenizer when available,
not a guessed characters-to-tokens ratio. Report unmeasured counts honestly.

- [x] Review the complete practices, purposes and individual activity procedures
      together before adoption or further live tests. The architect requested the
      full authoring pass before this feedback boundary.
- [x] For each purpose, explain the component's reason for existence, consumers,
      public service, responsibilities, collaboration boundaries, data/lifecycle,
      constraints, characteristic failure modes, measures and evolution strategy.
- [x] For each model activity, author detailed paragraphs covering mission, inputs,
      method, exact available operations, realistic evidence, expected output, completion
      requirements, repair/escalation routes and concrete good/bad scenarios.
- [x] Include complete originating findings, successful edit receipts, supplier and
      research answers, current check observations and run-log access in activity context.
      Fix the existing finding-propagation path tracked in #660; do not add a second store.
- [x] Design realistic fixtures around the actual public contract and assembled
      record shape. Explain filesystem layout, owner metadata, nested cwd, configuration,
      confinement and native availability. Avoid fixtures that manufacture a pass by
      bypassing the production boundary or by skipping the behavior under test.
- [x] Make Foundation's purpose broad shared technical strategy and reusable tooling.
      Revisit dependencies when a concrete wall or new capability requires it. Use
      conservative checks, rather than speculative exhaustive dependency analysis.
- [x] Give Director and Reviewer independent, detailed decision instructions;
      distinguish them from a steward planning or self-reviewing its own contribution.
- [x] Treat research as optional, component-owned learning with complete readable
      reports. Long instructions and reports are valid; no previews or size ceilings.
- [x] Fix the compact component index before expanding purposes: include identity,
      authored short summary and source reference; include the acting component's full
      purpose once. Make other full purposes readable through ordinary file operations.
- [x] Render complete selected instructions through inspect and activation using
      the same builder. Show source labels and architecture identity. Let Codex discover
      AGENTS.md and skills, and verify the delivered guidance reaches the real harness.
- [x] Retain the existing single-string request representation accepted by the
      architect. Make the complete purpose and selected activity procedure readable
      with source boundaries distinguishing guidance, task input and observations.
      Do not introduce a request-channel or CLI contract change for this rewrite.
- [x] Complete the authoring/static review of every component purpose, individual
      activity, operation/verification alignment and host-only procedure. The
      architect reviewed and approved the complete batch. The table records that
      completed guide work, not successful live behavior for every activity.
- [ ] Demonstrate improved decisions and useful delivery through the rewritten
      activities in the live lifecycle. Retain remaining capability gaps and failed
      observations; static validity and human approval alone do not complete this.

| Done | Component specification                                                | Activities requiring individual review                                   | Specific emphasis                                                    |
| ---- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| [x]  | [project](../../.arc/architecture/components/project.yaml)             | research, documentation, testing, implementation, review                 | Durable intent, owner-free goals, guide/result separation.           |
| [x]  | [foundation](../../.arc/architecture/components/foundation.yaml)       | research, documentation, testing, implementation, review                 | Broad tooling strategy, actual selectors, conservative reuse.        |
| [x]  | [cli-app](../../.arc/architecture/components/cli-app.yaml)             | research, documentation, testing, implementation, review                 | Live human/JSONL rendering, terminal questions and cancellation.     |
| [x]  | [agent](../../.arc/architecture/components/agent.yaml)                 | research, documentation, testing, implementation, review                 | Central actor interface, complete instructions and observations.     |
| [x]  | [team](../../.arc/architecture/components/team.yaml)                   | research, documentation, testing, implementation, review                 | Sole roster and ownership resolution across model versions.          |
| [x]  | [architecture](../../.arc/architecture/components/architecture.yaml)   | updating, research, documentation, testing, implementation, review       | Integrated resolution, exact approval, live adoption and validation. |
| [x]  | [commands](../../.arc/architecture/components/commands.yaml)           | research, documentation, testing, implementation, review                 | Transport-neutral structured lifecycle and event subscription.       |
| [x]  | [workflow](../../.arc/architecture/components/workflow.yaml)           | research, documentation, testing, implementation, review                 | Local recovery, canonical position, Plan → Architect → Run.          |
| [x]  | [direction](../../.arc/architecture/components/direction.yaml)         | planning, research, documentation, testing, implementation, review       | Initial sequencing, explicit escalation, final rejection.            |
| [x]  | [planner](../../.arc/architecture/components/planner.yaml)             | planning, research, documentation, testing, implementation, review       | Human objectives, owner-free goals, measured prior findings.         |
| [x]  | [execution](../../.arc/architecture/components/execution.yaml)         | research, documentation, testing, implementation, review                 | MCP checks/edits, checkpoint recovery, native events and metrics.    |
| [x]  | [coordination](../../.arc/architecture/components/coordination.yaml)   | research, documentation, testing, implementation, review                 | One journal/writer, ordered events, replay and durable cursors.      |
| [x]  | [collaboration](../../.arc/architecture/components/collaboration.yaml) | research, documentation, testing, implementation, review                 | External-effect identity, issue/PR reconciliation and links.         |
| [x]  | [verification](../../.arc/architecture/components/verification.yaml)   | research, documentation, testing, implementation, review                 | Applicable observations, truthful expected red, independent verdict. |
| [x]  | [reviewer](../../.arc/architecture/components/reviewer.yaml)           | assessment, research, documentation, testing, implementation, review     | Complete evidence, useful lessons, rejected criteria and costs.      |
| [x]  | [delivery](../../.arc/architecture/components/delivery.yaml)           | research, documentation, testing, implementation, review, release (host) | Verified staging, uncertain publication, host operation contract.    |
| [x]  | [manager](../../.arc/architecture/components/manager.yaml)             | research, documentation, testing, implementation, review                 | Guidance consistency, skills discovery, no duplicate policy.         |
| [x]  | [release](../../.arc/architecture/components/release.yaml)             | research, documentation, testing, implementation, review                 | CI parity, delivery records and separate production authority.       |

The host-only release activity receives a complete host lifecycle specification,
operation mapping, verification and failure behavior. It must not acquire a model
profile or a fabricated system prompt simply to fill an inventory row.

All 18 purposes and all 95 declared activity procedures are authored directly in
the component YAML specifications in [PR #673](https://github.com/fractalsynapse/arcnexus/pull/673).
The [complete review guide](https://github.com/fractalsynapse/arcnexus/blob/ffed7c41a9fde0008b807a0d99dc4e6a48f878e7/packages/architecture/docs/proposals/activity-instructions/review.md)
links every component and explains the shared role/standard composition. All ten
role instruction sets are rewritten. The architect approved the complete guide
batch and staging integration; the component rows record completed authoring and
review. Actual agent improvement remains a separate live acceptance claim.

At catalog commit `b4308901`, the existing builder assembled all 94 model
activities locally. With tiktoken 0.14.0 / o200k_base, purposes measured
4,004–4,150 tokens and resolved activity procedures excluding purpose measured
6,115–12,907 tokens. Activity-specific text alone measured 163–6,282; common
method is authored once in the selected role and Agent operating protocol.
No new runtime size gate, schema, channel, loader or product code was added.
The structural audit preserves owners, profiles, roles, grants, verification,
locked contracts and registry bytes. Specification validation passes.

Planner planning lacks a research-request mapping and Planner lacks a declared
research archive root. Native/provider command completion was also still open at
this snapshot.
The proposal exposes those gaps rather than claiming prose implements them.
The architect accepted the single input string, completed the requested review
and authorized #673 integration and resumed testing. [Issue #672](https://github.com/fractalsynapse/arcnexus/issues/672)
retains the review/approval record. Research mapping and native-command gaps
remained open rather than being completed by instruction text.

## E. Capture and stream the complete execution timeline

- [x] Extend the existing journal/evidence path and observer. Retain raw harness
      events plus host context and tool records; derive the timeline and metrics from
      those records. Do not introduce another telemetry database, logger framework,
      task scheduler or competing source of truth.
- [ ] Record event identity, sequence, timestamp, parent/correlation identity, run,
      round/phase/task, milestone, component, activity, effective profile/model,
      architecture and runtime identity. Associate updates with their original event/item.
- [x] Record the exact request and invocation configuration before activation, all
      exposed harness messages/item updates, tool calls and complete results/refusals,
      stdout/stderr, usage, errors, cancellations and final responses as they arrive.
      Preserve unknown event types and malformed raw output for diagnosis. Capture
      everything the provider exposes; explicitly identify fields it does not expose.
- [ ] Keep raw credential values out of invocation construction and records. Preserve
      complete project content and ordinary tool evidence in private application storage.
- [ ] Correlate harness tool events with local MCP shell, Data and service requests,
      edit receipts/checkpoints, check observations, answers, research, rewinds,
      escalations, approvals, model adoption and GitHub effects. Do not double-count a
      tool merely because both harness and host observed it.
- [x] Stream the same ordered observations immediately through Commands. Human CLI
      output identifies who is acting, what is happening, the outcome and its evidence.
      Long-running `--json` output becomes JSONL events ending with a typed result;
      `inspect --json` remains one read-only result. Record this CLI change in the amendment.
- [ ] Handle UTF-8 and JSON record boundaries, stderr separation, cancellation,
      terminal errors and restart without losing the acknowledged prefix. Use ordinary
      stream backpressure without dropping events, truncation, polling-only final
      output, a new buffer quota or a new work timeout.
- [ ] Give every model activity mapped read-only access to this run's timeline and
      complete retained artifacts, including relevant previous attempts. Keep evidence
      marked as observations, never instructions or approval. Reuse existing complete
      file reads and journal provenance checks; no paging/chunked file API.
- [ ] Evaluate the Codex SDK against the installed provider and required flags with
      a real parity check. Prefer its typed streaming interface if it preserves all
      necessary behavior. It wraps the CLI, so switching alone does not create missing
      observations. Keep one production adapter, not parallel SDK and CLI lifecycles.
      Include the configured request representation and complete event coverage in that
      evaluation, not just final-response parity.
- [ ] Verify the real provider path emits useful events before completion, records
      tool results and usage, handles an unknown event, and leaves a complete reviewable
      record after interruption. Do not promise hidden provider internals or fabricate them.

## F. Continuously measure and optimize time, tokens and cost

- [ ] Continuously update totals for the whole invocation and breakdowns by round,
      phase, task, component, activity and execution profile. Preserve both the profile
      alias and resolved provider/model/settings used for that activation.
- [ ] Record wall-clock start/end, elapsed time to date and command and check durations.
      Attribute model/provider time, checks, tool work, handoffs, retries, approvals
      and publication where observable. Distinguish inclusive from exclusive durations
      so nested intervals are not summed twice. Show approval wait separately from
      active engineering time while retaining both in total elapsed time.
- [x] Record provider-reported input, cached input, cache-write input, output and
      reasoning usage where present, at turn and activation scope. Preserve the raw
      provider accounting semantics; do not add subset fields twice. Missing usage is
      unknown, not zero. Measure prompt/artifact bytes separately from actual tokens.
- [ ] Resolve profile-specific cost against a verified dated pricing source or
      configured billing basis. Keep the pricing/model identity with the estimate;
      distinguish estimates from billed cost, subscriptions and unavailable pricing.
      Do not hardcode stale rates or derive dollar claims from token counts alone.
- [ ] Report cost and time of failures, repairs, repeated no-change activations,
      repeated checks, Direction calls and successful staging delivery. Link each
      aggregate back to its records. Compare meaningful outcomes and quality as well
      as raw throughput, without treating fewer tokens as automatic success.
- [ ] Feed measured findings and previous optimization results into every later
      Plan and Architect assessment. Agents use the live log to avoid redundant work;
      implementation/profile/prompt changes record a hypothesis and the observed
      before/after outcome. Preserve model quality, acceptance and human-approved
      profile choices. Architectural changes retain their approval boundary.
- [ ] Make this an ongoing loop responsibility, not a one-time audit. No automatic
      token/time budget, usage ceiling, timeout, report cap or unapproved profile switch
      follows from measurement. [Accepted limits](../../.arc/architecture/accepted-limits.md)
      remains the sole approval log for actual quantitative limits.

Acceptance: while a real task runs, a human can see elapsed work, current actor,
profile usage and attributable cost where known. Afterwards the complete timeline
explains the result and where effort went. The next round demonstrably uses it to
choose or evaluate a useful efficiency correction.

## G. Verify the integrated path, then qualify refinement

- [ ] Record intent, establish focused public regressions and observe the relevant
      failing cases before implementing behavior changes. Use meaningful fixture
      assertions and keep native/simulated/provider evidence distinct.
- [ ] Assemble architecture reload, activity grants and completion verification, logging and
      the full prompt catalog before repeating expensive integration campaigns. Run
      focused checks during construction and refresh only evidence affected by edits.
- [ ] Apply formatting, lint, TypeScript, ownership/specification/guidance checks,
      relevant built-program tests, real native confinement and current-head CI.
      Required assembled checks remain mandatory; report each category separately.
- [ ] Demonstrate one platform-led task using the corrected prompts and checks:
      ordinary failure repairs within its milestone, complete answers and edits are
      reused, an approved model update is adopted, events stream live, and one PR
      reaches staging. No operator source/DB repair or weakened acceptance.
- [ ] Finish `refine` through the existing Workflow/Coordination lifecycle, preserving
      the previously approved standalone commands, approval and restart behavior.
- [ ] Run production `arcnexus refine --rounds 3`. Invoke Planner, Architect and
      Director for every approved goal in each round. Demonstrate approved guide
      refinement, useful implementation and later consumption of earlier findings.
- [ ] Retain a report linking assessments, exact approvals, runtime/model versions,
      complete event timelines, repairs, issues/PRs, checks and staging commits. Include
      elapsed time, tokens and cost attribution overall and per profile, and comparisons
      that show whether efficiency improved. Execution-path corrections restart the
      qualification streak; historical assisted attempts do not count.

## Completion evidence

At checklist creation, no behavior above is claimed implemented or qualified.
Documentation validation is separate from executable checks, hosted CI, native
observations and live acceptance. Mark each box only with the relevant observed
evidence; keep failure and operator-assistance history intact.

The first implementation batch applies the exact approved contract amendment and
connects native/host observations to durable journal identities, complete readable
timeline files and human/JSONL output. One event-derived projection reports live
elapsed time and provider usage by execution profile, model and reasoning setting.
Complete raw messages and MCP payloads stay in evidence files; ordinary task-state
reads use references. Missing usage and unverified pricing remain unknown.

Local evidence for this batch: build, strict TypeScript, lint, formatting and
specification/ownership/guidance checks pass; 379 native-enabled built-program
tests pass with no failures or skips. The observed failing regressions and check
logs are retained in application storage. A real read-only Director observation
(run 97) then used the production provider, read real project sources through MCP,
and returned a valid plan: 44.3 seconds wall time, 87,083 reported input tokens
(69,632 cached) and 1,745 output tokens. Its complete timeline, exact request and
provider results are retained outside source. Cost remains unknown. It made no
source changes and earns no delivery or qualification credit. That batch's
`0e4da679` passed [CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44646556705).

The operation batch recorded at this snapshot used one resolver for inspection,
execution and check identity. It supported typed scalar/argv-array parameters with
provenance and enforced required passing checks even when the model omitted them or
predicted red. Its 53 focused built-program cases passed, including a real confined
argv/cache test. That typed operation-parameter model was later superseded by
Issue 842 (#854); current boundaries are described in the
[Architecture obligations](../../packages/architecture/contract.md#obligations),
[Shell contract](../../packages/shell/contract.md),
[Data contract](../../packages/data/contract.md) and reusable scripts under
`.arc/architecture/scripts`. That batch did not include test-selector support or
activate unapproved catalog declarations. The subsequent adoption batch passed
394 native-enabled built-program cases and
[CI at b41c162c](https://github.com/fractalsynapse/arcnexus/actions/runs/44653859480).
That batch did not complete the catalog rewrite. The later authoring proposal is
recorded in D; review/adoption and broader architecture merge/provenance were
later contracted and implemented, execution economics (#849) delivered
phase/timing/supplier/check analysis, and verified monetary pricing, refinement
consumption and live three-round qualification remain outstanding. The live streak
remains 0/3.

The shared test command now accepts declared tag/level and literal path selection,
with explicit native-test opt-in. Its metadata reader validates literal fields
against catalog/path ownership without executing tests, and loads TypeScript only
when discovery is needed. Existing suites now declare their metadata; the incorrect
CLI owner label was corrected. The selected native integration command passed
28 tests with no skips. Empty selections fail explicitly. This supplies the real
command API for operation parameter overrides; new active catalog mappings still
need exact guide approval.

The assembled selector batch passes all 400 native-enabled built-program tests
with no failures or skips, plus build, lint and formatting. Its explicit native
selection refuses disabled execution rather than reporting skipped native cases
as a native pass. These checks remain separate from real platform-led staging
delivery and the three-round qualification.

Production run 98 opened #661 for the source-linked component index. It completed
Documentation, observed a meaningful failing regression, implemented the change,
passed owner checks and repaired one malformed Implementation response with that
same caller; Direction was invoked once. The run then exposed recursive payload
duplication when an activity read its timeline (#663), plus stale elapsed-time
updates during ongoing events (#662). It was deliberately cancelled through the
normal signal path before continuing final evidence reads. Its task checkpoint
`4f5862a35633ee881622a29fcdeb6cf0d96249f9`, issue, failed observations and complete
raw evidence remain retained. Cleanup removed its worktree, without candidate
file edits or database repair. This is a controlled interruption, not clean-cycle
credit.

The existing-path corrections pass 403 native-enabled built-program tests with
no failures or skips, plus build, lint and formatting. The timeline's live/replayed
canonical shape references complete artifacts rather than embedding its own
read results. Streaming still forwards full observed detail. The same projection
refreshes elapsed time on ongoing events and marks unfinished terminated native
observations incomplete with unknown total duration. No store, scheduler, content
ceiling or retry budget was introduced. Resume the exact retained goal through
that validated runtime; hosted CI and live delivery remain separate gates.

## Recent delivered evidence

These observations update the historical entries above without changing the status
of the interrupted attempts or claiming the full integrated acceptance in G.

- **Source-linked context:** #664 delivered the acting component's complete context
  and a discoverable foreign-component index. The earlier run 98 interruption
  remains recorded; subsequent delivery does not turn it into a clean run.
- **Approved quality foundation:** #665 passed 424 native-enabled built-program
  tests, with zero failures or skips, plus build, strict types, format, lint and
  specification/ownership/guidance validation. Its
  [Development CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44690280804)
  and [Staging CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44690620527)
  passed at the delivered candidate and staging commit respectively.
- **Real local-repair delivery:** run 100 addressed #660/#666 through #667, with
  one initial Direction invocation and one PR. Testing repaired lint failures;
  Implementation repaired type/build failures; self-review rewound locally to
  Testing for stronger journal-replay assertions and then completed Implementation
  and self-review again. No operator candidate edits or database repair were used.
  Independent review accepted the assembled candidate. The run took approximately
  19.84 minutes; complete requests, check logs, repair events and profile measurements
  remain outside source in `660-live-delivery-report.json` and `660-live.jsonl`.
- **Latest delivered baseline:** staging `05a87607` passed 426 native-enabled
  built-program tests, with zero failures or skips. #667's
  [Development CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44693117969)
  and [Staging CI](https://github.com/fractalsynapse/arcnexus/actions/runs/44693315751)
  passed. This is evidence for that baseline, not the unfinished #668 candidate.
- **Measurements:** observed input/cached-input/output usage and elapsed time are
  attributed by profile and resolved model; unreported cache-write/reasoning usage
  remains unknown. Monetary cost is unknown because no verified pricing/billing
  basis has been supplied. Round/phase analysis and demonstrated later use of
  findings remain open.

The complete catalog rewrite is approved and merged in #673; these earlier
passes do not prove its agent behavior. Full same-run adoption and production
refinement remain unproved. Keep the live streak at **0/3** until authorized
production acceptance actually completes under the accepted guidance.

## Retained run 101 and resumed testing

Run 101 of #668 ended in a durable hold before staging. Coordination and
Execution contributions completed, but Workflow's implementation still lacked
the required realistic Planner and multi-attempt regression proof. The final
response requested repair to the current Implementation activity even though no
earlier rewind target was available. The exact terminal diagnostic was:

> Steward reply repair failed: Unavailable local repair: workflow/implementation;
> available rewind targets: none. Finish the current activity; do not jump forward
> or skip an incomplete Step.

The attempt made 41 native activations and six Direction invocations. Its task
identity is `c2bffee5a1df1b17c2054831dd5fe2e2e8e7272260143efb8ce4aa3492a8ed12`;
branch `668-task` retains checkpoint
`9e429f0e6c151b961d4fb4fcab09851202ba8844`. Normal cleanup removed its
worktree. No operator candidate edits or database repair were used, no PR reached
staging, and this is not a successful qualification round. Complete requests,
messages, checks and failed observations remain in application storage.

The D procedures directly address the observed failure decisions. Testing
establishes valid red without demanding future Implementation, real Planner mode
tests cannot be replaced by a fake propose method, recovered history must contain
distinct findings/answers/usage/outcomes from all relevant attempts, and
Implementation repairs its owned tests in place when no earlier Testing target
exists. These are accepted instructions, not claims that the runtime defect is already
fixed. After human review and #673 staging CI, run 102 resumed the same goal
without operator candidate edits or database repair. It ended by controlled cancellation as recorded below; qualification remains 0/3.

## Run 102 evaluation and approved profile experiment

Run 102 used accepted guidance `ffed7c41` with the unchanged installed runtime.
The actual native request contained the complete selected purpose, activity, role
and Agent protocol; the retained comparison found no truncation. It reused the
existing issue and checkpoints and made **zero Direction invocations**.
Tool/check failures and three self-review findings returned to Workflow's caller
or Implementation activity inside the same milestone.

The attempt improved real-Planner exploration coverage, fresh-service recovery
tests, round-specific reporting and sequence deduplication. Those contributions
remain retained, not delivered. Three reviews still found the same essential gap:
an unfinished child must resume with distinct observations across attempts and
multiple rounds, with exact originating references, answers, usage and outcomes.
The steward repeatedly supplied narrower completed-child fixtures. Green owner
checks did not establish that missing behavior.

After 33.40 minutes and seven native activations, normal SIGINT ended the attempt.
Cleanup removed its worktree; there were no operator candidate edits, database
repairs or bypassed checks. The journal retains local checkpoint
`d2074f22e8cd1fe512f3ba7b7bdc0fb409ef52f6` and last confirmed remote checkpoint
`f40d32c6c2d2d0339032466d3fa026fe47ddd5e0`. Normal Execution recovery reconciles
pending checkpoints before adopting the next staging base. This is a controlled
test interruption, not a completed delivery or qualification round.

The retained report `673-live-evaluation-report.json` records profile usage and
timing. Luna had four activations, with 30,884,341 reported input tokens of which
30,176,640 were cached, and 55,746 output tokens. Sol had three review activations,
with 3,180,595 reported input tokens of which 2,727,296 were cached, and 5,571 output
tokens. Cached input is a subset, not an additional total. Provider-reported
categories remain distinct; monetary cost remains unknown without a verified
pricing/billing basis. Interrupted work is not assigned invented complete usage.

The request-composition observation also found 571 evidence-reference occurrences
representing 351 unique references in one assignment. Its Task section accounted
for 163,356 of 236,652 request bytes. Removing redundant representations through
existing complete indexes is a potential later simplification; no information cap
or implementation change is introduced by this observation.

The architect approved the exact
[one-field profile experiment](https://github.com/fractalsynapse/arcnexus/issues/668#issuecomment-7037329841):
Workflow Implementation changes from `gpt-luna` to `gpt-sol`. This delivery
applies only that approved profile change. All other profiles, instructions,
operations, verification, ownership, original acceptance, locked contracts and
registry bytes stay unchanged. Resume the exact retained goal after verified
staging integration and compare the result. Do not infer success from the profile
selection, add a limit, or weaken the required recovery proof.

## Run 103 progress, failure and caller-recovery correction

Run 103 used accepted source `5f91f4a6` and installed runtime code `05a87607`.
The retained task now has five accepted milestones. During this attempt, Workflow
Implementation on Sol established unfinished-child continuation across attempts,
real provider usage and nested Architect-history recovery, and passed self-review.
Coordination supplied canonical descendant history and completed-round discovery
across invocations through its existing journal. Both contributions passed owner
checks and self-review. Execution's prior admission/inventory work remains accepted.
Downstream context consumption, Commands/CLI wiring, assembled independent review
and staging delivery remain pending. No #668 delivery PR was produced.

Three explicit cross-owner supplier requests invoked Direction. Ordinary checks
and a Workflow self-review finding remained local. Execution Testing repeatedly
reported unfinished work as blocked despite acknowledging that checked editing
was available. The host rejected unsupported blocks and returned their exact
diagnostics to the caller. Optional Astra research completed a fixture-design
report and resumed Terra with the complete answer. Terra again returned blocked
without a reason. Reply recovery then held on the repeated diagnostic because its
input identity recognized file changes but not the newly completed research.

The typed terminal result was `blocked`, exit 1, at 2026-11-20T11:42:29Z. Normal
cleanup removed the worktree. Local and remote `668-task` both retain checkpoint
`2ac828d42b83082ec258d3addabace7ce6edb6c2`. No operator candidate edits, database
repair or bypassed checks occurred. Failed observations remain retained. The
research report is in external evidence as `103-2190-research.md`; its proposed
component archive remains pending the steward's checked archival action.

The attempt took 59.51 minutes and 24 native activations. Provider turns completing
normally do not imply acceptance of the steward's work. Reported input includes
the cached subset shown separately:

| Profile | Activations | Input tokens | Cached input subset | Output tokens |
| --- | --- | --- | --- | --- |
| gpt-sol | 13 | 24,924,587 | 23,147,520 | 63,103 |
| gpt-terra | 8 | 16,139,417 | 14,759,552 | 18,534 |
| gpt-luna | 2 | 6,479,273 | 6,257,664 | 17,805 |
| gpt-astra | 1 | 3,016,918 | 2,818,944 | 9,773 |

Monetary cost remains unknown without a verified pricing/billing basis. The full
stream, terminal receipt and measurements remain outside source as
`670-sol-refine-live.jsonl`, `670-sol-refine-live-exit.json` and
`670-sol-refine-live-summary.json`. Qualification remains **0/3**.

The named bootstrap fix in #675 extends the existing reply-input fingerprint to
include completed research and clarification answers. Identical answers and
unrelated artifacts cannot manufacture progress; there is no new retry count,
limit, store or orchestration path. Focused public steward regressions first
observed the incorrect hold for both new answer types while duplicate controls
passed. Runtime validation and live delivery are separate requirements.

The architect separately approved the exact
[Execution Testing profile trial](https://github.com/fractalsynapse/arcnexus/issues/675#issuecomment-7038726833):
only `execution/testing.profile` changes from `gpt-terra` to `gpt-sol`.
All other profiles, instructions, operations, verification, ownership, acceptance,
locked contracts and registry bytes stay unchanged. This does not establish a
general model ranking or authorize automatic profile substitution. After verified
integration, resume the exact retained #668 task with its plan, checkpoint and
complete research answer through normal Execution recovery.


## Retained refinement attempts 104–106 and caller prevention correction

[PR #676](https://github.com/fractalsynapse/arcnexus/pull/676) delivered the completed
answer repair identity and exact approved Execution Testing profile change at
staging `c5655fb4`. All 431 native-enabled tests and exact-head Development and
Staging CI passed. This is bootstrap evidence, not refinement qualification.

Attempt 104 found recursive fixture evidence copying: read-file bodies were copied
into subsequent controlled-provider messages. Its test eventually passed, but the
fixture had generated hundreds of megabytes of transcript content. The operator
cancelled normally and retained the diagnosis in
[#677](https://github.com/fractalsynapse/arcnexus/issues/677). Attempt 105 tried to
send implementation feedback through an inbox contribution, whose documented scope
is read-only. The host correctly refused the write; the operator cancelled that
attempt and resumed through the ordinary CLI. Neither attempt counts as clean.

Attempt 106 corrected those fixture copies through mapped edits. Subsequent owner
checks completed in approximately 19–25 seconds. Self-review returned missing
Commands and CLI test coverage locally to Testing, without Director replanning.
Commands passed its improved boundary scenarios and review. CLI review identified
numeric round-count rounding and missing real-process streaming/cancellation
proof. Genuine supplier work then migrated exact count types across components.
Eight milestones remain accepted; partial scoped corrections remain checkpointed.

The final Coordination request asked `cli-app` for work but linked
`refine-commands-exact-rounds`, whose accepted owner is `commands`. Two Director
proposals could not satisfy that inconsistent request. The host should have returned
the error to its caller before Direction. The run ended blocked, exit 1, at
2026-11-20T13:37:17Z. Checkpoint `edb75e7933d8e0be07301ffc4a5aa17c761efe9b`
is retained on `668-task`; normal cleanup removed the worktree. The raw stream and
terminal receipt remain in external storage as `677-cli-resumed-live.jsonl` and
`677-cli-resumed-live-exit.json`.

Attempt 106 took 75.25 minutes and 31 activations. Reported input was 50,342,955
tokens, including a cached subset of 45,912,064, and output was 119,679 tokens.
Cost remains unknown without a verified billing/pricing basis. These observations
show useful progress and meaningful local review, not reliable end-to-end delivery
or isolated proof that instructions alone caused the improvement.

The #678 batch returns invalid accepted-owner supplier links through the existing
caller repair, including after retained acknowledgment or activation. It uses one
Direction-owned validation rule, the canonical accepted plan and journal, with no
new store, limit, retry ceiling or orchestration path. Its exact proposed guidance
batch is [caller-quality](../../packages/architecture/docs/proposals/caller-quality/README.md):
Testing must reject plausible wrong behavior, fixture responses must reference
complete original artifacts instead of recursively copying them, and every Architect
update must assess purpose/activity effectiveness against objectives, goals and
run findings. The architect approved exact patch `25a53ca4e47f`; its guide bytes were applied
with verified before/after digests. Live resumption and the
three-round production qualification remain outstanding.


#678 local verification: six new public-boundary regressions cover local MCP refusal,
structured reply repair, unchanged invalid-reply holds, exact diagnostic retention
across answer continuation, and real SQLite reopen after acknowledged request or
activation. The initial valid fixture observed the intended missing caller refusal,
missing structured repair and premature Direction invocation. A later focused red
caught diagnostic loss in the proposed continuation merge and was corrected before
integration. The final assembled native-enabled run passed all 437 tests with no
failures or skips. Formatting, lint, strict TypeScript and specification/ownership/
contract/link/skill checks passed. These are local engineering observations;
current-head CI, staging delivery and live #668 resumption remain separate.


The architect also requested comparison of the next updated run with attempt 106.
Retain the original checkpoint, actor outputs, review findings, repair routes,
request sizes and profile-specific time/token measurements before resumption.
Compare actual subsequent output and progress, not only passing counts. The host
validation correction and guidance both change; resumed pending work differs from
the prior full attempt, so aggregate differences do not isolate prompt causality.

## Verified caller recovery and platform Architect delivery

- [x] [PR #679](https://github.com/fractalsynapse/arcnexus/pull/679) delivered
      #678 at `4d82c905`: one Direction-owned supplier-link validation rule,
      caller repair through existing journal history, and the exact approved
      instruction batch. Six new regressions and all 437 native-enabled tests
      passed. Both [Development](https://github.com/fractalsynapse/arcnexus/actions/runs/44756026569)
      and [Staging](https://github.com/fractalsynapse/arcnexus/actions/runs/44756268855)
      CI passed. No additional recovery store, retry ceiling or orchestration path
      was introduced.
- [x] Compare the next real run with attempt 106. Attempt 107 returned the invalid
      supplier link to Coordination without invoking Direction, establishing the
      caller correction in production. It then held on unchanged failed checks:
      the steward acknowledged unfinished foreign work but returned completed
      without requesting it. Its 2.23 minutes, two activations, zero Director calls,
      1,065,464 input tokens including 931,328 cached, and 3,994 output tokens are
      observations of an earlier hold, not a successful efficiency result. Attempt
      106 took 75.25 minutes and made five Director calls, but covered different
      work. Neither run completed delivery or qualification.
- [x] Use the updated Architecture activity to assess the observed failure.
      Run 108 inspected objectives, goals, the accepted plan, real requests,
      transcripts, checks and relevant instructions. It proposed exact batch
      `9730646a057f`; the architect approved its
      [complete diff and prerequisite](https://github.com/fractalsynapse/arcnexus/issues/680#issuecomment-7042750155).
      It clarifies that required unfinished foreign work needs an explicit
      supplier request even when already present in the accepted plan.
- [x] Deliver that prerequisite inside Architect through the normal platform.
      Parent 109 and child 110 produced issue #681 and one PR, #682, merged at
      `6fba1f13`. Execution Testing established the public failing assertion;
      Implementation corrected the existing feedback; self-review, independent
      review, assembled checks and delivery completed without operator candidate
      edits. The host applied the exact approved guide bytes and recorded their
      in-run adoption. All 440 native-enabled tests passed after integration;
      [Development](https://github.com/fractalsynapse/arcnexus/actions/runs/44762201969)
      and [Staging](https://github.com/fractalsynapse/arcnexus/actions/runs/44762467886)
      CI passed. This proves one real Architect prerequisite delivery, not an
      automated refinement round.
- [ ] Finish retained #668 delivery, compare its final outputs and repair routes
      with attempts 106 and 107, then qualify the production `refine --rounds 3`
      lifecycle. Run 111 retained nine accepted milestones. CLI self-review
      has twice rejected shallow streaming assertions and returned exact findings
      locally. Those useful findings also show remaining fixture/assertion
      weaknesses; green owner checks do not supersede them.

Run 111 ended by controlled SIGINT at 2026-11-20T16:06:13Z after 40.35 minutes,
18 activations and three Director invocations. Ordinary streaming review repairs
remained local. There were 81 check observations representing 68 distinct
executions, with 31 failures and 13 reused-result observations,
including fixture setup, assertion, formatting, lint and type failures. The
operator stopped the attempt after repeated fixture corrections still failed to
establish the reviewed controlled-phase streaming proof. This is not a successful
delivery or qualification round. Normal cleanup removed the worktree and retained
local checkpoint `88412d63699e9af46c31a841bad65a1a4b8e79b0`; the last observed
remote checkpoint was `2aeb36d053480e716f7092e54d18d9ba16c948fa`.
Normal Execution recovery must reconcile those retained checkpoints before
resumption. No operator source or database repair was performed.

Reported input was 40,059,293 tokens including 37,439,872 cached, with 67,145 output
tokens. Luna had ten activations, including the interrupted activation without
reported usage: 32,141,670 reported input, 30,608,384 cached and 44,469 output tokens.
Sol had eight completed activations: 7,917,623 input, 6,831,488 cached and 22,676
output tokens. Cached input is a subset, not an additional total. These figures
retain missing usage honestly and do not establish a causal profile comparison.
The architect approved the CLI Implementation experiment and expanded it to every
active `gpt-luna` and `gpt-terra` activity mapping for testing. The recorded
[approval](https://github.com/fractalsynapse/arcnexus/issues/668#issuecomment-7047956021)
authorizes 34 mappings across all 18 component specifications to use `gpt-sol`.
Workflow Implementation and Execution Testing already use Sol. Research remains
Astra. Historical observations and dormant profile definitions retain their
original identities; this is an explicit catalog change, not automatic runtime
substitution. Verify and deliver this batch, then resume the exact retained task
through normal checkpoint recovery. Profile selection alone does not establish
delivery or qualification success.

Complete comparison artifacts, approval receipts, requests, measurements and failed
observations remain in external application storage. The corresponding records
are `678-run106-vs107-comparison.json`, `680-architect-delivery-proof.json` and
`680-recovered-refine-live.jsonl`. Monetary cost remains unknown without a verified
pricing or billing basis. These deliveries show useful instruction evaluation and
local recovery; they do not establish that instructions alone caused improvement
or that the full refinement loop is reliable.

## All-Sol continuation and final-review evidence handoff

[PR #683](https://github.com/fractalsynapse/arcnexus/pull/683) delivered the
approved profile mappings and preceding checklist at `0ea0b179`. All 34 changed
activity requests resolved to Sol through built inspection; research remained
Astra. [Development](https://github.com/fractalsynapse/arcnexus/actions/runs/44797130730)
and [Staging](https://github.com/fractalsynapse/arcnexus/actions/runs/44797393840)
CI passed. The rebuilt runtime's 209 JavaScript files had the same compiled digest
as the previous validated runtime; this experiment changed catalog selection.

Run 112 resumed directly at CLI Implementation and preserved the acknowledged
checkpoint history. Sol repaired a controlled JSONL streaming fixture; self-review
then identified missing live human-output proof, which returned locally to
Implementation and passed the next review. Commands, Coordination, Workflow and
Release completed their remaining work and self-review. All fourteen milestones
are accepted in the retained journal, with no Director invocation during this
attempt. This does not replace the independent assembled verdict.

The assembled build, types, formatting, lint and test checks passed. The test
runner reported 494 tests: 478 passed, sixteen optional native tests skipped and
zero failures. Before final review, the attempt had 47 distinct numerical-status
check executions, including one locally corrected failure, and six not-applicable
check results. Reused observations are not additional executions. The attempt
took 22.26 minutes and made fifteen activations, all on Sol. Reported input was
22,337,803 tokens including 20,031,872 cached, and output was 30,582 tokens.
The refused Reviewer activation has no reported usage; monetary cost is unknown.

Independent review did not start. Codex `0.166.0-alpha.6` rejected the recorded
3,043,129-character request at its external `turn/start` boundary. Approximately
2.75 MB represented 11,434 unique artifact paths repeated inline with the same
directory prefix. The complete request, exact refusal and invocation remain in
`112-1090-native-request.json`, `112-1092-codex.stderr.log` and
`112-1093-native-invocation.json` outside source. Run 112 ended failed at
2026-11-20T19:19:44Z. Normal cleanup retained matching local and remote checkpoint
`eee978131264d5862924facc1e358c6b8030c73b` and removed the worktree. No candidate
hand-edits, database repair, bypassed checks or delivery occurred.

[#684](https://github.com/fractalsynapse/arcnexus/issues/684) names the missing
bootstrap capability: final assessment and citation repair must use the existing
complete file index, as Verification VI-4 already requires. Reuse Execution's
canonical retained-evidence helper through its public entry; preserve its existing
format, original files, candidate, acceptance and citation authority. The
[Reviewer evidence procedure](../../packages/reviewer/docs/evidence.md) records
that intent. The public regression first observed the inline-list defect and now
passes for assessment and successive citation repairs without repeating checks.
Assembled verification, current-head CI and the real retained-task delivery remain
separate requirements. No new store, recovery state, size threshold, cap,
truncation, sampling or pagination is introduced. Qualification remains **0/3**.

#684 local verification passed all 441 native-enabled tests with no failures or
skips. Replaying the actual refused assignment through the shared request builder
produced 281,107 characters, with assignment, milestones and acceptance unchanged.
The complete 2,757,756-byte file index retains 11,308 original artifact references;
the existing helper omits 126 superseded index projections from its reference list
while leaving those files retained. No research report or execution artifact was
trimmed or deleted. The real resumed Reviewer and staging delivery remain the
required live proof.

## Independent review completed; hosted-check recovery

[PR #685](https://github.com/fractalsynapse/arcnexus/pull/685) staged the existing
evidence-index reuse at `d76beaf3`. Both Development and Staging CI passed.
Run 113 then demonstrated the real handoff: Reviewer read the complete
2,760,410-byte index with 11,319 references through MCP and accepted all 38
criteria. The indexed request was 281,468 bytes. The complete read receipt and
comparison remain in external `684-live-index-read-proof.json`.

ArcNexus opened [PR #686](https://github.com/fractalsynapse/arcnexus/pull/686)
for the retained #668 candidate at `9d600582`. Local assembly passed 495 tests
(479 passes, sixteen optional native skips). Hosted Development then failed three
Workflow refinement-recovery fixture tests, while specification, formatting, lint
and TypeScript checks passed. Run 113 ended failed; it is not a successful delivery
or qualification round. Its full provider job log remains outside source in
`686-development-provider-job.log`.

[#687](https://github.com/fractalsynapse/arcnexus/issues/687) bootstraps the missing
DE-17 path: preserve complete hosted diagnostics, independently assess the actual
defect, route a criterion-linked rejection through the existing Direction and
steward workflow, refresh affected verification, and reuse the same PR. Ordinary
steward failures remain local. Provider reconciliation precedes replay, including
when the staging base or checkpoint head changes. An unchanged finding holds
durably; a changed external gate is observed again rather than presumed failed.
The accountable platform steward must repair the #686 fixture; operator edits to
that candidate are not part of this bootstrap. Qualification remains **0/3**.

#687 local assembly passed all 451 native-enabled tests without failures or skips,
plus specification/ownership/guidance validation, formatting, lint and strict
TypeScript compilation. Public regressions first observed the abort and diagnostic
loss. Current-head CI, staging integration and the real #686 recovery remain
separate outstanding proof.
The added production-shaped regression first reproduced Execution's existing-PR
refusal, then verified actual worktree reconstruction after a staging advance,
preserving both checkpoint edits and staging files. Unrecognized PRs and divergent
checkpoints remain refused.
