# Coordination sessions

The [contract](contract.md) defines accepted persistence behavior. This reference
serves Coordination implementers and Workflow consumers choosing admission and
recovery operations. Hosted CO-2/CO-21 behavior below is accepted intent for #809;
it is not a claim of implementation, PostgreSQL evidence or assembled delivery.
Workflow owns sequencing through its [lifecycle](../workflow/contract.md).

## Writer and child sessions — CO-2, CO-21

Standalone SQLite retains one project writer across foreground refinement's
sequential Plan, Architect and goal sessions, transitions and interactive approval
handling. Use `Coordination.admit` for the root and `Journal.child` for children
on its shared connection. Completing or closing a child leaves the parent writer
intact; independent roots cannot borrow it. Hosted PostgreSQL instead admits
independent invocations with distinct receipts and fenced execution writers.
An unfinished Refine must not reserve the project against independent admission.
Children within each receipt remain sequential; admission never grants publication.

### Existing records and writers

The [public entry](src/index.ts) exposes the journal and `WorkflowRequests`.
Trusted command composition calls `WorkflowRequests.submit`; the existing
`arcnexus_coordination.workflow_requests` row retains `id`, `project`,
`principal`, immutable admitted `request` and `revision`, `ordinal`,
`logical_task`, `execution`, `state`, `worker`, `scoped_claim`,
`version`, `gate`, `reply`, `answers` and `outcome`.
A receipt is admission identity, not a worker or attempt. Preserve explicit Run's
full-goal digest; do not reinterpret journal task identities as a newly approved
per-command admission digest formula.

Host claim and session composition use `WorkflowRequests.claim`,
`hostedProjectCoordination` and `Journal.assertWriter`. Journal admission writes
`runs.id` for an attempt, `goal_id` for the complete goal digest, `task_id`
for retained logical work, `parent_id` for actual ancestry and hosted
`request_id` for the receipt. `Journal.record` appends `events`;
`Journal.finish` stores a terminal observation and deactivates the attempt
transactionally. Workflow supplies observations and advancement decisions;
Coordination persists them. `Coordination.round` retains `rounds.inventory`
under its `namespace`; `completeRound` closes the captured round. Restart
must reuse that pinned inventory and receipt, including earlier parent attempts
and nested goal children.

### Accepted hosted eligibility and recovery

Extend the existing receipt lifecycle rather than creating a scheduler store.
Retain trusted outage provenance, scoped operator intent and required-supplier
relationships: outage work precedes eligible focused Plan, Architect, explicit
Run and their required suppliers, which precede Refine and inventory assessments.
Use FIFO among equally eligible work. Model labels confer neither priority nor
authority. Exact approval and prerequisite gates make receipts ineligible;
capacity incompatibility retains a canonical wait reason and receipt without
holding a worker. Trusted compatibility and occupancy inputs require their owning
public boundaries; a receipt-only fixture cannot prove production capacity wiring.

`WorkflowRequests.settle` retains an exact gate as `waiting` and releases the
worker. `answer` records the complete answer against that gate before queuing
continuation; another receipt's answer cannot unblock it. The proposal and baseline
must already be retained before asking. Missing or stale approval cannot advance
the cursor. Interactive standalone writer retention and hosted pending-worker
release have different lifecycles.

Cooperative yield uses Workflow's public `RefinementYieldBoundary` and
`RefinementYieldAcknowledgment` declarations from its
[public entry](../workflow/src/index.ts). Workflow selects a completed phase or
goal boundary after outstanding effects are reconciled. Coordination must atomically
retain the acknowledgment and continuation cursor, deactivate the attempt and
requeue the same receipt without a terminal invocation outcome. An unfinished
phase or goal is not a yield boundary. Reclaim must consume that cursor through
normal resumed invocation inspection and reject stale writers. Pending approval
releases its worker independently of cooperative yield.

`WorkflowRequests.recover` requires confirmation that the assigned worker stopped;
`reconcileHosted` scopes retirement to its receipt. Worker age alone is not proof
of death. Preserve sibling claims, gates and observations. Retain the staging
integration fence and both uncertain-effect and landed-staging barriers.
`Journal.withStagingIntegration` protects serialized staging effects; admission
priority cannot bypass it. If staging moved, revalidate affected pending work and
evidence while preserving completed observations and exact approvals still applicable.

### Crash boundaries and validation

Store child completion before parent advancement; the resumed Workflow reads
`childEvents` or `childTimeline` before deciding what remains. Execution owns
filesystem reconstruction and checkpoint reconciliation through its
[contract](../execution/contract.md): acknowledge edits only after checkpoints.
Preserve issue, branch, PR, answer and activity identities across attempts.
Observe uncertain remote effects before replay. Historical held, failed and
cancelled attempts remain their actual outcomes after successful continuation.

Use a successor PostgreSQL migration with a public export and explicit db-app
composition and upgrade requirements. Preserve existing migration identities and
digests. Drain and reconcile hosted writers before enabling the changed policy
across participating Hosts. Verified SQLite cutover preserves its source and
checks imported identity, events, approvals, artifacts and unfinished positions;
a declaration alone proves neither upgrade nor restart safety.

Public regressions must distinguish trusted ordering, exact-gate isolation,
competing claims, stale writers and worker loss using actual PostgreSQL. Recovery
fixtures retain real rounds, pinned inventories, receipt reclaim and resumed
invocation inspection, including nested children and staging barriers. Public
Workflow-shaped fixtures establish the local boundary; actual orchestration
remains assembled acceptance. Retain standalone SQLite sequencing regressions.

Receipt views, timelines and round reports derive from these records; none is a
second authority for approval or task position. Databases, transcripts and bulk
evidence remain outside maintained source. No new timeout, retry budget, event
ceiling, paging requirement or historical rewrite is introduced.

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
