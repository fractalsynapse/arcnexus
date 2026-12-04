# Coordination sessions

The [contract](contract.md) defines the accepted persistence boundary. The
following intent supports #615 before behavior changes; it does not establish
implementation or live qualification. Workflow owns sequencing through its
[refinement lifecycle](../workflow/contract.md).

## Required-check contribution intent — CO-29–CO-32

For Coordination implementers and consumers of the #821 prerequisite, this section
explains the intended persistence handoff before behavioral changes. The
[locked contribution clauses](contract.md#required-check-contribution-on-the-original-receipt)
are authoritative. At captured staging revision
`f80917166a8a85639b3bd913df238e10296d6ef7`, the public entry exports
`WorkflowRequests` and `Journal`; the inspected API does not yet expose the
required-check contribution and retained-result operations described below.
This is implementation intent, not callable supplier proof, migration proof or
managed PostgreSQL check evidence. Keep `disposable-postgresql` false; this work
does not add operation or activity bindings.

### Existing records and responsible callers

Hosted persistence uses the existing `arcnexus_coordination` schema.
[WorkflowRequests](src/postgres/workflow-requests.ts) retains command admission
in `workflow_requests`: `id` is the original receipt, `project` the verified
repository, `principal` the initiating operator and `execution` the bound logical
execution. `revision`, `request`, `runtime`, `worker`, `scoped_claim` and
`version` retain assignment context; `gate`, `reply`, `answers`, `outcome` and
`state` retain command progress. The trusted application submits through
`submit`; the assigned Host uses `claim` and `bind`, then `settle` for a
receipt-level held or terminal result. `recover` requires confirmation that the
named worker stopped. None of these receipt operations alone establishes atomic
required-check completion.

The [journal schema](src/postgres/schema.ts) retains attempts in `runs`
(`id`, `task_id`, `goal_id`, `parent_id`, `lease`, `active`) and their
append-only observations in `events` (`id`, `run`, `content`, `recorded_at`),
scoped by `project`. The
[hosted admission migration](src/postgres/parallel-schema.ts) associates runs
with `request_id` and fences the receipt assignment. A logical execution,
full-goal digest, actual attempt and receipt have distinct identities.
Coordination validates those relationships rather than trusting an arbitrary
event body as evidence of ownership.

The Host writes through Coordination's public services; callers do not insert
rows directly. Workflow records accepted positions and chooses continuation.
Foreground refinement and its sequential phase/task sessions share the ancestor
writer through `Journal.child`; `Journal.finish` records a child's terminal
outcome without completing its parent. Hosted project-exclusive admission remains
reserved across those children and approval waits. Releasing an affected check
or Host claim must not remove that reservation or admit a competing root.

### Contribution input, acknowledgement and retained read

The public `WorkflowRequests.assignRequiredCheck(owner, assignment)` retains an
assignment; `completeRequiredCheck(owner, result)` atomically fences completion;
`requiredChecks(caller, receipt)` returns committed results for the initiating
principal. The exported `RequiredCheckAssignment` and `RequiredCheckResult` types
and their schemas in [required-check.ts](src/required-check.ts) define the inputs.
`owner` contains the verified `remote`, current `worker` and original `request`;
`caller` contains `remote` and initiating `principal`. A result contains its exact
`assignment`, observed `outcome` and complete `artifacts` references.

Normal `databaseSetupPlugin.migrate` and `verifyPlatformDatabase` now include the
owner-exported `requiredCheckMigration` through the registered migration sequence.
The public regression fixture uses that setup followed by verified cutover,
receipt submission, claim, hosted journal admission and binding. No direct row
writes substitute for those transitions. The contribution methods are present;
exact-candidate controlled PostgreSQL green remains required before callable
supplier readiness can be claimed. Inputs must identify the original receipt and
logical execution, exact candidate, captured authority, owner/activity, resolved
check and parameters, admitted provider/runtime, opaque fixture provenance and
attempt ownership fence. Completion retains the actual outcome and complete
artifact references together with that context. A retained read exposes that
same context, ownership and acknowledged outcome so consumers can distinguish
applicable evidence from historical observations.

Fixture provenance is an opaque retained identity, never a socket path,
credential or permission to prepare a runtime. Trusted Host composition owns
fixture creation and assignment; Coordination preserves its observed identity.
Changing the candidate, authority or resolved check context invalidates silent
reuse. Setup failure, unavailable capacity, interruption and behavioral failure
must remain distinguishable from an intended red or actual green.

Outcome acceptance atomically checks the original receipt/execution relationship,
retained check context and current attempt fence, then commits the outcome and
canonical observation together. Stale ownership, context mismatch and duplicate
completion are refused before another accepted outcome or continuation can be
authorized. A replay can reveal the original acknowledgement without becoming
another completion. Valid completion and sibling receipts, claims, gates and
evidence remain intact. Workflow consumes these facts under captured acceptance;
a contribution does not finish the feature, release a parent or replace review.

### Deliberate Host claim release

Use `releaseRequiredCheck(owner, assignment, gate)` before closing the Host journal
when waiting exclusively for that retained check. Under the same project, receipt
and run locks, it validates the pending assignment and records its original fence
with the released receipt version and gate in the canonical event stream.
It releases only the Host claim; admission and the exclusive parent reservation
remain. An ordinary `settle` wait does not grant this authority.

Completion during that wait requires the exact retained assignment, original worker
and lease, unchanged released receipt version and gate, and no cancellation.
Answering, reclaiming or otherwise updating the receipt invalidates that release
fence. Duplicate completion remains refused. A released check result does not answer
the gate or authorize Workflow continuation. This correction remains subject to
exact-candidate controlled PostgreSQL verification.

### Recovery and validation handoff

After worker loss, reopen real isolated PostgreSQL through the public lifecycle,
confirm departed ownership by identity and reconcile acknowledgement before
replay. An outcome committed before response loss must be readable on the same
receipt. An uncommitted or uncertain outcome must not become success. Release or
replace only the affected claim while preserving admission, parent reservation,
original acceptance, complete artifacts and historical failed/interrupted attempts.

Preserve the existing crash ordering: retain a proposal before asking its
question, record the complete answer before resumption, acknowledge an edit only
after its checkpoint, and record child completion before parent advancement.
[Workflow](../workflow/contract.md) owns advancement;
[Execution](../execution/contract.md) owns filesystem/checkpoint reconciliation
and observation of uncertain external effects before replay. Preserve issue,
branch, PR, answer and activity identities across attempts. Reports and timelines
derive from canonical records and registered external artifacts; databases,
transcripts and generated indexes stay outside source.

Use the existing migration mechanism for any added contribution storage. Validate
persisted fields and receipt/run relationships before exposing applicable results;
preserve historical events and unfinished positions. Missing historical fields
cannot be synthesized into a successful contribution. Schema creation without
reopened-store observations is not restart evidence.

Testing must first retain an intended failing public regression for the missing
behavior, then Implementation must retain corrected green on exact candidates.
Use contract-shaped fixtures with actual isolated PostgreSQL, not direct table
writes as a substitute for public transitions. Exercise complete identity
retention (durable-check-identity), atomic stale/duplicate refusal with valid
completion and sibling isolation (durable-check-fencing), and reopened-store
worker-loss reconciliation and claim release (durable-check-recovery).
The independently reviewed supplier handoff must name callable operations, exact
input/result shapes, exercised fixture usage, candidate and captured check
identities, complete red/green artifacts and applicable check evidence
(durable-check-callable-supplier). That handoff precedes downstream consumers;
assembled Workflow continuation, confined fixture access and live managed staging
remain separately evidenced responsibilities. No new admission lane, scheduler,
evidence store or quantitative limit is required.

## Writer and child sessions — CO-21

Use the existing SQLite runs, events and rounds for one verified project.
Foreground refinement retains the project writer across sequential Plan,
Architect and goal sessions, including phase transitions and active approval
handling. Admit sessions through `Journal.child` on that writer. Each child has
its own logical task identity and journal; completing or closing it leaves the
parent writer and shared connection intact. Independent roots cannot borrow the
writer. Standalone commands retain their normal admission path.

Recovery uses the existing departed-writer reconciliation before a replacement
continues the retained invocation. It preserves observations from interrupted
ancestors and descendants. No additional scheduler, writer store or state
database participates.

## Invocation, round and inventory identity — CO-22

Reuse foreground cycle identities to distinguish attempts at one unfinished
invocation from a fresh invocation after completion. Journal the requested total
and the round, phase and goal position. Retrying the same command resumes the
first unfinished position with that total; a changed total is refused while the
invocation is unfinished. After completion, a subsequent invocation receives
fresh phase and goal identities even when its requested total and goal text match.

Reuse existing round storage to capture the exact approved priority-ordered
inventory after Plan and Architect. Keep that inventory immutable through an
interrupted Run phase. Capture a fresh inventory after the next round's Plan and
Architect. Namespace round selection by its consumer and refinement invocation
and round, so standalone task-run inventory cannot be selected as refinement
inventory or vice versa. Attempts retain the same logical phase or inventory-entry
task identity; identical goal text in a fresh round identifies fresh work.

## Recovery observations and decisions — CO-22, CO-23

Expose complete ordered child history through `Journal.childEvents` using the
same goal and scope used for admission. Before starting unfinished work, Workflow
reads retained phase and goal outcomes. If a child completed but its parent
crashed before recording completion, the successful child terminal observation
is sufficient to recover that position without repeating assessment or delivery.
Successful read-only planned and no-change assessments must remain recoverable
alongside task delivery outcomes. An interruption or pending decision is not
successful completion.

Retain exact proposals and their baselines, approvals and declines, complete
answers, goal outcomes, issues, branches, PR references and acknowledged file
checkpoints. An unanswered noninteractive gate remains durably pending. Interactive
answers and later invocations continue the same phase and round; elapsed time
cannot advance approval. A decline preserves submitted intent and accepted
authority. Reconcile uncertain external effects against their observations before
replay, preserving original acceptance and ownership.

Record the actual runtime identity used and retain validated runtime-adoption
observations at the existing safe boundary. A validated newer installed runtime
can continue retained progress. Workflow admits each phase or task against freshly
accepted staging authority and retains the approved in-run adoption boundary;
Coordination does not freeze authority for the invocation or authorize declarations.

## Descendant history intent — CO-REF-DESCENDANT-HISTORY

For Workflow consumers assembling retained phase evidence, the intended public
addition is `Journal.childTimeline(goal: string, scope: string): JournalEvent[]`.
This query is not implemented or demonstrated by this intent note. It reads the
existing connection without admission, writes, another store or a new cursor.
An unknown child returns an empty array.

Use the exact full goal and admission scope passed to `Journal.child` on the
parent journal. Child identity uses the same derivation: the full-goal digest and
the scope encoded with the parent's logical `taskID`. A logical task identifies
retained work; each `runs.id` identifies one attempt. The same goal in a different
scope or parent logical task is different work. A resumed parent retains its
logical identity, while a fresh completed invocation has a new identity.

Start with every `runs` row for that child `task_id`. Follow
`runs.parent_id` to children of those attempts, include every attempt sharing
each discovered descendant's `task_id`, and repeat through their children.
Both relationships are necessary: following only the current attempt loses older
findings, while following physical descendants alone can miss a later
continuation of a nested logical task. Select each resulting event once from
`events`, joined by `events.run = runs.id`, in global numeric `events.id` order.
The query must exclude the calling parent, sibling phases, other rounds, other
invocations and unrelated roots; matching goal text alone never widens its scope.

Return the canonical `JournalEvent` shape defined in the
[public entry](src/index.ts): `sequence` is the original event ID rendered as a
string, `run` is its originating attempt, `taskID` and `goalID` come from that
attempt, `parent` is its actual parent run when present, `timestamp` is the
recorded timestamp or honest historical null, and `observation` is the complete
parsed content. Preserve artifact references and correlation fields within that
content. Do not renumber, synthesize replay timestamps, invent parents or turn
old observations into new execution. Repeated reads expose the same acknowledged
prefix and any subsequently committed events, without duplicate sequences.

`Journal.child` continues to admit ordinary sequential children sharing the
writer. `childEvents` continues to return only the named immediate logical
child's unframed observations across attempts. `timeline` continues to return
canonical events for the receiving journal's own logical task across attempts.
Neither existing read gains descendant semantics. The new query requires no
schema change or historical rewrite: existing additive initialization retains
`task_id`, `parent_id` and timestamps, including null historical timestamps.
Only recorded relationships establish ancestry; absent historical relationships
must not be guessed.

Coordination records observations through `record` and atomically records an
attempt's terminal outcome through `finish`. Workflow owns the decision to
advance after reading a successful child outcome, including the crash window
between child completion and parent acknowledgement. Workflow also owns report
production, round isolation at admission and the actual nested Architect supplier
integration regression. [Execution](../execution/contract.md) owns checkpoint
and filesystem reconciliation: a checked edit is acknowledged after its checkpoint,
an answer is stored before continuation, and uncertain publication is observed
before replay. This read changes none of those boundaries or retained approvals,
issues, branches, PRs and answers. Historical interrupted outcomes remain visible.

Real SQLite regressions must create children through the public admission API,
close and reopen storage, and exercise nested interrupted attempts and later
continuations. Give attempts distinct findings, complete multiline answers,
explicit profile usage and terminal outcomes. Assert complete canonical records,
global ordering, unique sequences and exclusion of sibling phases, other rounds,
fresh invocations and unrelated roots, including equal goal text in different
scopes. Retain existing `childEvents` and standalone assertions. The supplier
handoff must identify this API, exercised public fixture usage and retained
verification evidence; deterministic results do not establish live acceptance.
No event cap, paging protocol, scheduler or duplicated evidence store is required.

## Cross-invocation completed-round discovery intent

This intent precedes behavior changes for CO-REF-ROUND-DISCOVERY,
CO-REF-ROUND-REFERENCES, CO-REF-ROUND-RECOVERY and CO-REF-ROUND-HANDOFF.
It answers the discovery gap raised by supplier milestone
`refine-execution-round-consumption` for EX-REF-ROUND-CONSUMPTION in
[Execution's correction](../execution/docs/refinement.md#completed-round-consumption-correction).
The audience is the Coordination implementer and Execution consumer. Preserve
the completed admission, inventory and descendant-history contributions.

### Public selection and canonical identities

Add `Journal.completedRounds(): JournalEvent[]` to the
[public Journal entry](src/index.ts). This is intended behavior, not an available
or demonstrated operation at this documentation step. Read the existing
project connection without admission, writes, another cursor or another store.
Return all persisted top-level `{ completedRound }` observations matching
Workflow's public
[CompletedRefinementRound](../workflow/src/index.ts) handoff, joined from
`events.run` to `runs.id`, ordered by global numeric `events.id` ascending.
Return an empty array when none exist. Do not select progress, report
registration alone, child success alone, standalone round completion, nested
copies of observations or unrelated events as completed rounds.

Workflow owns the meaning and production of this marker through its
[completed-round handoff](../workflow/refinement.md#public-completed-round-handoff-for-execution).
Its producer retains the registered report and then records the marker only
after both phases and every captured goal complete. A round can therefore be
discoverable while its foreground invocation is still unfinished. Do not require
a later parent cursor acknowledgement or whole-invocation terminal success:
a crash between marker persistence and parent advancement must not hide the
completed round. Coordination selects the persisted observation; it does not
reassess goals or manufacture completion from a report or cursor.

Return complete canonical `JournalEvent` records, using the same framing as
`timeline()` and `childTimeline()`: original string `sequence`, originating
numeric `run`, logical `taskID`, full-goal digest `goalID`, actual optional
parent run, recorded `timestamp` or historical null, and complete parsed
`observation`. Preserve `completedRound.invocation`, `round`, `report`,
`findings`, `measurements` and `evidence` without rewriting their contents.
Select each event identity once; repeated reads must not create new identities
or relabel old events as current execution. Round numbers can repeat in fresh
invocations and must not be used alone to collapse observations.

The connection already belongs to one verified repository: trusted application
storage and the verified remote digest select its `tasks.sqlite`.
A normal child sharing that connection can discover prior completed invocations,
not just its own ancestry. Another project's store is outside the query.
No directory-name lookup, goal-text matching or live parent link can substitute
for that project boundary. `findings()` retains its existing failure/repair
selection. `childEvents()`, `childTimeline()` and `timeline()` retain their
existing logical-task scopes; none supplies project-wide cross-invocation
discovery. Writer ownership and standalone admission remain unchanged.

### Reports, originating references and authorization

The marker's `report` is a registered external artifact path. Its `findings`
and `measurements` are original event sequence references, not file paths.
Workflow's current report contains the complete canonical originating frames
and the event-derived measurement projection; its `evidence` collection
preserves originating evidence paths. Return the entire marker and frame so
Execution can expose that report, follow its full originating observations and
carry their complete finding, answer, measurement and artifact references into
normal Planner, Architect and Director requests.

Existing `Journal.artifactRecorded(path)` checks original top-level
`{ artifact: path }` registrations across this project's events.
[Execution's file reader](../execution/src/tool-files.ts) consults that operation
for retained absolute paths and enforces its regular-file and alias checks.
Discovery neither registers referenced files nor grants access because a string
appears in a marker or report. A registered originating artifact in this project
remains readable by a normal child through `HostTask.readFile` and mapped
read-file; an unregistered or solely foreign-project artifact gains no access
from discovery. Explicit task evidence retains its existing authorization path.

Execution owns activation enrichment, including first calls, resumed callers
and later invocations, through the normal HostTask boundary. Workflow owns
report production and phase advancement. Coordination adds no Workflow
dependency or duplicate report format, copies no findings into goal files and
creates no second evidence store. Preserve full answers and originating content;
no previews, truncation, paging protocol or automatic profile substitution.

### Recovery evidence and supplier handoff

No schema change or data rewrite is needed: `events` already retains content,
run identity and timestamps, and `runs` retains task, goal and parent identities.
Existing additive initialization remains authoritative. Historical rows without
a completion marker must not be backfilled from inferred success. A schema
declaration alone does not demonstrate recovery.

Before implementation, Testing must exercise the new public selection against
isolated real SQLite storage and observe the missing behavior. Create sessions
through public admission with distinct invocations, rounds, interrupted attempts,
complete findings, multiline answers, explicit profile usage and registered
artifacts using Workflow's actual public record shape. Close and reopen storage,
resume an unfinished invocation, and begin a fresh invocation after completion.
Assert all complete canonical frames in global order, stable unique sequences,
retained origin identities and exclusion of incomplete rounds, unrelated events
and another verified project. Include a persisted completion marker before
parent cursor acknowledgement, and demonstrate unchanged child history,
failure/repair findings and writer exclusion. Controlled contract-shaped records
establish this selection boundary; genuine Workflow production and prepared
actor consumption remain assembled owner responsibilities.

The later completed supplier answer must name `Journal.completedRounds()`,
its return shape, project scope and ordering, explain registered-report and
originating-reference retrieval through the existing authorization boundary,
and link the exercised public fixture and retained current owner-check evidence.
This documentation step supplies intent only; it does not claim that behavioral
evidence, independent acceptance, staging delivery or live qualification exists.

## Evidence and derived reports — CO-24, CO-25

The journal and its referenced external artifacts remain the evidence source.
Preserve complete originating findings, answers, provider and tool observations,
correlations, terminal outcomes and recovery events. The existing observer follows
persisted events without a competing log store.

A readable round report outside source derives references to phase assessments,
exact guide decisions, goal outcomes, issues and PRs, checks, recovery events,
source and runtime identities, and delivered commits. Derive elapsed time and
provider-reported token usage by execution profile from the existing event-derived
measurements. Missing usage and unknown pricing or cost remain unknown.

Make completed-round findings and measurement references directly available as
observations to subsequent Planner, Architect and Director assessments. Preserve
access to their complete originating artifacts without previews, truncation,
paging loops or automatic profile substitutions. Reports are derived views;
objective and goal files do not become execution records or another evidence store.

## Evidence required

Real SQLite boundary scenarios must establish writer retention across sequential
children and transitions, refusal of competing roots during active gates, child
completion without parent release, and departed-writer recovery. Recovery scenarios
must establish unchanged-total resume and changed-total refusal, fresh completed
cycles, inventory isolation, and recovery of successful child completion before
parent acknowledgement. They must also retain exact decisions, outcomes and
historical observations for subsequent assessments. Documentation records intent;
deterministic evidence and the separate production refinement streak establish
their respective acceptance.
