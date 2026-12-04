# Coordination sessions

The [contract](contract.md) defines the accepted persistence boundary. The
following intent supports #615 before behavior changes; it does not establish
implementation or live qualification. Workflow owns sequencing through its
[refinement lifecycle](../workflow/contract.md).

## Hosted admission and recovery intent — #809

This section guides Coordination implementers and consumers of the hosted store.
It records the accepted CO-2/CO-21 target before implementation; it does not
claim current PostgreSQL, assembled Workflow or live delivery evidence.
The SQLite descriptions below continue to describe the standalone lane.

### Authority and current boundary

The [locked contract](contract.md) is canonical. The current documentation
activation follows exact proposal
`cf2b2b96be3be859202b821b2937398def31bbc2635038a587d1e6887c549901`,
approved against `3e1175cac820a038381525fac6dc130135951145`. Its protected
contract SHA-256 is
`06cb81fc85653bebf18e6a96c207da4122905cc0fd1d8e805bf424676622e1c3`.
That decision restores the reviewed #817 intent under the current receipt;
historical proposals, red observations and approvals retain their original
candidate and authority. A matching contract is not implementation evidence.

The [current admission migration](src/postgres/parallel-schema.ts) distinguishes
explicit goals through `logical_task`, using their full-goal digest, but still
reserves guide workflows project-wide. Its `reserve_workflow_lane` trigger can
therefore reject a scoped Plan while Refine is unfinished.
[WorkflowRequests](src/postgres/workflow-requests.ts) currently orders claims by
`ordinal`; this alone does not establish trusted eligibility or priority.
Testing must retain the meaningful historical admission red and repair invalid
fixtures without changing the required behavior.

### Canonical records and responsible callers

| Record | Writer and meaning |
| --- | --- |
| `workflow_requests` | Commands' authorized submission calls `WorkflowRequests.submit`. The receipt retains project, principal, request, revision, runtime pin, execution, ordinal, version and exact gate/answer state. Admission must retain independent valid requests even without an available worker. |
| `runs` | Host-backed `Coordination.admit` and `Journal.child` retain logical `task_id`, goal digest, attempt ID, parent, receipt and writer lease. One execution has one active root writer; its children remain sequential on the shared connection. |
| `events` | Host consumers call `Journal.record` and `finish` for append-only observations and singular terminal outcomes. Workflow owns phase and goal advancement; a receipt projection cannot replace those observations. |
| `rounds` | `Coordination.round` pins inventory in its namespace; `completeRound` closes it after successful goal work. Resume consumes that exact inventory rather than recapturing current goal files. |
| `pending_staging` and staging integration records | The existing fenced publication boundary retains uncertain effects and landed-staging barriers. Independent admission does not remove publication protection. |

The [public entry](src/index.ts) owns the operation names.
`WorkflowRequests.claim`, `bind`, `settle`, `answer` and `recover` connect
the hosted worker lifecycle to retained execution. Reads through `read`,
`list`, `readExecution` and journal timelines must expose canonical state
without creating another scheduler or mutable priority projection.

### Intended admission, ordering and waits

Extend the existing receipt lifecycle to independent hosted Plan, Architect,
explicit Run, inventory Run and Refine. Preserve immutable admitted inputs,
idempotent exact receipt replay and refusal of a different request for the same
active logical task. Existing explicit Run identity remains the full-goal digest;
do not mistake an attempt ID or filesystem path for an admission identity.

#### Duplicate admission decision

For `809-coordination-authority`, `809-coordination-ordering` and
`809-coordination-recovery`, the architect's complete recorded decision in
`333-4-clarification.json` (SHA-256
`e130f32d46b12bce4f6d65496a7813108face295d7d2c43271330941c448bc2b`)
resolves the uncertainty identified by the retained
[admission research](../../.arc/research/coordination/e1e4f5a4f5fcef6fe1e451e1f9579830a8d7eeec63feb9e03dcd24006681ab09.md)
(SHA-256 `ba2910d27bf16f999d9499ca7712dacebd95de0447331b0fbcddfc3adfcff16c`).
This is accepted implementation intent, not evidence of implemented admission.
The host retains the complete decision with the receipt and criterion evidence.
It does not approve new protected bytes or supersede historical approvals;
any required contract wording uses the existing exact Coordination owner gate.

Duplicate identity is scoped to the verified project and individual command
variant. Keep variants distinct and use these equivalences while work is unfinished:

| Command variant | Duplicate identity |
| --- | --- |
| Plan draft, Architect draft or documentation-settings draft | The full validated payload within that variant. Distinct complete drafts may have separate receipts for the same target; identical complete drafts conflict. An explicit target revision inside a validated draft participates in its identity. |
| Scoped Plan objective | The exact validated objective within its variant. |
| Whole-project Plan exploration | One unfinished namespace across captured revisions and documentation selections. |
| Plan recommendation | The same exact optional focus conflicts across captured revisions and documentation selections; different exact focuses can be distinct within the variant. |
| Explicit Architect feedback | The exact validated feedback within its variant; retain the distinct omitted-feedback assessment form. |
| Explicit Run | The existing full-goal digest. |
| Refine | One unfinished family across requested totals. A changed total cannot bypass the retained invocation's total validation. |
| Inventory Run | One unfinished namespace across captured revisions, retaining its pinned inventory. |

A captured deployment or staging revision change alone cannot give an otherwise
identical validated request a new duplicate identity. Captured documentation
selection remains an immutable receipt input even where it does not distinguish
duplicates. Independent drafts for a shared target still require exact preimages,
applicable protected approvals and serialized, revalidated staging publication.

Keep this logical duplicate key separate from the receipt's immutable execution
fence. `WorkflowRequests.submit` must replay an exact receipt idempotently and
report the active conflicting identity for another unfinished duplicate, creating
no duplicate row. Admission must validate the command's actual root goal and
scope before binding `workflow_requests.execution` to `runs.task_id`; accepting
an arbitrary first root or comparing every duplicate key directly to
`runs.goal_id` is insufficient. Preserve exact claims, current worker ownership,
sequential children and stale-writer refusal.

The successor must keep round visibility scoped to the addressed receipt and
invocation rather than hiding every round with a non-null logical key or exposing
a sibling's inventory. Preserve continuation `execution`, `proposal`,
`baseline`, `afterRun`, `source` and `scopeReceipt`, including legacy null
scope receipts, through the existing retry and recovery readers. Reclaim resumes
the same receipt, pending position and pinned inventory; it does not replace
original acceptance, historical authority or completed observations.

Public regressions must distinguish distinct same-target drafts from identical
drafts, explicit draft target revisions from captured revisions, exact objectives
and feedback from exploration and recommendation equivalences, and changed Refine
totals and inventory revisions from fresh work after completion. Pair admission
observations with mismatched-root refusal, exact replay, informative conflict
identity and reopen/reclaim observations through the existing store. Preserve
earlier migration identities and digests, historical red, pending and landed
staging barriers and standalone SQLite sequencing. Actual PostgreSQL recovery
evidence remains required; full orchestration remains assembled verification.

Persist eligibility and attributable priority with the receipt in the existing
store. Trusted outage work precedes focused work; scoped Plan objectives,
Architect feedback or drafts, explicit goals and their validated required
suppliers precede Refine and inventory assessments. Equally eligible work is
FIFO. Model labels cannot establish priority. Approval and prerequisite gates
prevent claims until their exact conditions hold. Capacity unavailability retains
the same receipt with an observable wait reason.

Consume supplied provider facts through the existing public boundaries.
[Platform's public admission](../platform/src/index.ts) exposes
`resolveCapacity` and assignment validation; configured admitted capacity alone
does not assert a free compatible worker or runtime availability.
Use the existing launcher pool's compatible occupancy observations rather than
inventing another pool or inferring priority from discovery order. Revalidate
facts for transactional claim and yield decisions; an earlier successful
observation grants no execution authority.

### Durable yield and crash boundaries

Workflow supplies the successful completed phase or goal and reconciled next
position through its public `RefinementYieldBoundary` and
`TaskSession.acknowledgeYield`
[declarations](../workflow/src/index.ts). Coordination's intended persistence
must validate that boundary against retained children, rounds and pinned inventory,
then durably acknowledge it, deactivate the writer attempt and requeue the same
receipt atomically. Return `RefinementYieldAcknowledgment` only after commit.
Do not record invocation terminal completion. Refuse unfinished children,
unreconciled effects and unresolved staging barriers. Focused work must actually
be eligible and compatible capacity occupied for cooperative yield; an approval
wait releases its worker independently of that condition.

Retain the exact proposal before asking, and the complete answer before resuming.
`settle` already retains a gate while clearing the worker; `answer` addresses
the exact caller, receipt and gate. Neither process exit nor elapsed time approves
a proposal. A new worker restores that same gate and cursor without touching a
sibling receipt.

A checked edit is acknowledged only after Execution secures its checkpoint.
Child success committed before parent advancement is discovered through
`childEvents` or `childTimeline`, including prior attempts and nested goals.
After yield or worker loss, reclaim only the addressed receipt with a fresh fence;
stale writers must fail before further effects. Use `recover` and
`reconcileHosted` with actual stopped-worker confirmation, not lease age.
[Execution](../execution/contract.md) reconciles workspaces and uncertain remote
effects before replay. Preserve issue, branch, PR, complete answers, checkpoint
and original activity identities; old failed or held attempts remain historical.

Resume inspects the retained invocation and inventory before advancing. When
staging has moved, Workflow and Execution revalidate affected pending work and
evidence under the current accepted model, preserving original acceptance,
historical authority and still-applicable exact approvals. Priority grants no
staging publication or production authority.

#### Intended acknowledgment and reconciliation API

The following additions to the [Coordination public entry](src/index.ts) are
implementation intent, not available methods or PostgreSQL proof. They resolve
the owned API decisions identified in retained report `339-733-research.md`
(SHA-256 `d8c697fb2f3edb81b366a2723b360359cfe3463bcda20334d52d17b42134609a`).
Reuse Workflow's exported boundary and acknowledgment types; do not define
another cursor or copy its schemas.

- `Journal.acknowledgeYield(boundary: RefinementYieldBoundary, acquisition:
  { capacity: Pick<CapacityHandoff, "decide">; focused: AssignmentAdmission;
  yielding: AssignmentAdmission; signal: AbortSignal }):
  Promise<RefinementYieldAcknowledgment | undefined>` is the hosted root-writer
  acquisition operation. An ineligible or unavailable boundary returns no
  acknowledgment; stale authority, conflicting content, cancellation and
  operational failures reject. SQLite and child journals refuse hosted yield.
  The intended host adapter for Workflow's declared
  `TaskSession.acknowledgeYield` supplies these trusted collaborators; Workflow
  retains boundary selection. The caller does not acquire dispatch first or
  supply an already-acquired `CapacityDecision`.
- `WorkflowRequests.reconcileYield(principal: string, receipt: string,
  boundary: RefinementYieldBoundary): Promise<RefinementYieldAcknowledgment | undefined>`
  is the intended authorized recovery reader, independent of the original
  Journal connection and running claim. It returns the original exact committed
  acknowledgment, or absence only after settlement under the existing
  project/receipt serialization barrier. Authorization failure, conflicting
  content or inability to establish settlement rejects; uncertainty is never
  represented as absence. This reader grants no writer authority.

Consume Launcher's public `CapacityHandoff.decide(focused, consumer, yielding)`
and `CapacityDecision` through its [public entry](../../apps/launcher/src/index.ts).
The joint observation must identify the eligible focused receipt's compatible
demand and the addressed Refine receipt occupying that capacity. Available
capacity or unrelated occupancy does not authorize yield. Await the complete
consumer under the existing provider dispatch, using the single-use
`decision.commit(effect)` around the durable operation. Coordination rechecks
durable eligibility, ordering, receipt/root identity, execution lease, retained
child success, continuation, inventory and staging barriers inside its transaction.
A capacity snapshot alone authorizes none of these facts.

The acknowledgment key is the verified project, receipt, invocation and completed
position: boundary kind and round, plus phase for a phase boundary or goal index
for a goal boundary. Validate these against the retained root and round namespace.
Neither attempt, worker name nor payload digest creates a different key.
Compare the entire validated boundary, including admission, child identity and
outcome, total, next position, inventory identity and complete ordered goals,
and reconciliation evidence. Preserve array order and significant string content;
object serialization order does not create different content. An existing key
with differing content is a conflict without writes.

The canonical append-only acknowledgment in the existing journal retains that key,
complete boundary and original evidence references. In the same transaction,
deactivate the exact writer attempt and requeue its receipt, clearing its worker
claim while preserving invocation identity and pinned inventory. Do not call the
individually transactional `record` or `finish` inside this operation. Reuse their
canonical event construction and fencing predicates. No terminal invocation
outcome is written. Exact replay returns the original acknowledgment and evidence
without a second event, requeue or retirement, including after reclaim by the same
worker name with a replacement lease. Positive replay must not require or restore
the old lease and must leave the replacement attempt untouched.

#### Intended acquisition entry and lock order

These signatures extend the preceding implementation intent for consumers and
regression authors. They are not implemented acquisition methods. They resolve
the enclosing-entry gap in retained
[lock-order research](../../.arc/research/coordination/2e95f958375c080d66f78813cad2813cdebe38dbe8a45f5952e27f26ef6efd73.md)
(report `351-211-research.md`, SHA-256
`031d1b336d0a9ae234289e24b851525c0e0c59b6955d6c4fe41566adbdfe1485`).

Extend `WorkflowRequests.claim(owner, acquisition: {
capacity: Pick<CapacityHandoff, "decide">; target: AssignmentAdmission;
signal: AbortSignal }): Promise<ClaimedReceipt | undefined>`, retaining the
existing owner fields `remote`, `worker`, `revision`, optional `runtime`
and exact `request`. This is the ordered hosted claim acquisition entry.
The target must match the addressed receipt, verified project/remote,
admitted revision and runtime; it cannot redirect the owner's request.
Trusted composition supplies authenticated Platform `AssignmentAdmission`
identities and Launcher's public `CapacityHandoff`, using their existing
public entries. Submitted command fields cannot supply trusted collaborators.
A claim requires available compatible capacity; occupied or unavailable capacity
returns no claim and retains the receipt's canonical wait observation.
There is no claim from a copied observation or a nested `decide`.

Both acquisition entries check an already-aborted caller signal and local mode,
then synchronously reserve their local connection for the complete asynchronous
operation before the first await. Yield reserves the Journal's existing shared
SessionPeer ownership; ordered claim reserves its existing WorkflowRequests
database Client. All operations on that reserved connection refuse reentry
before database or FIFO I/O; separate connections remain ordinary competitors.
Do not begin a transaction or hold project, receipt or run locks during queued
provider acquisition. Any preliminary database read is only a selection hint:
finish its transaction and release every conflicting lock before calling
`decide`. Drain outstanding cross-connection bind work before taking locks
that would prevent that work from settling.

Yield calls `capacity.decide(focused, consumer, yielding)`; claim calls
`capacity.decide(target, consumer)`. Await the complete decision consumer.
Inside the single-use `decision.commit(effect)`, acquire the existing project
transaction advisory lock, then the required receipt/run locks on the operation's
same connection. Provider dispatch stays held through transaction settlement.
The Journal yield transaction remains on its SessionPeer, never on
WorkflowRequests' separate Client. Preliminary selection confers no durable
eligibility. After all waits, reread cancellation, exact gates/prerequisites,
priority and FIFO eligibility, immutable identity, current claim/fence and
applicable staging state. Yield also revalidates the complete retained boundary,
children and inventory described above. If the selected focused receipt became
ineligible or lost its ordering position while acquisition waited, refuse the
mutation; do not substitute another receipt under the old capability.

Respect the existing staging-to-project order. Establish safe-boundary exclusion
of concurrent publication through the existing writer/staging lifecycle before
project/receipt locks; never wait for staging integration while holding them.
Reading barrier rows alone does not establish that exclusion. Avoid locking
unrelated historical receipts during eligibility selection. Where a finished
retry candidate overlaps the lock set, `queueRetry` must acquire the project
lock before its receipt UPDATE, preserving the existing public retry operation
and trigger behavior. Provider-first acquisition does not itself fix a reverse
receipt-to-project edge.

Observe caller cancellation, `decision.signal` and connection lifetime before
authorization and throughout the durable effect. Cancellation while dispatch is
queued latches refusal: once the existing dispatch callback is entered it must
perform no database mutation or COMMIT. The current public dispatch does not
promise removal of a queued callback; await its eventual settlement and release
local ownership in all outcomes. Already-aborted entry leaves a healthy connection
usable. Database-wait cancellation and uncertain COMMIT retain the teardown and
reconciliation rules below. Normal ineligibility rolls back any begun transaction
and returns no acknowledgment/claim; operational and cleanup failures reject
with retained evidence. Always release dispatch and local reservation after
settlement, without touching sibling leases or replacing committed history.

Public PostgreSQL regressions must call these enclosing acquisition entries,
including their prechecks. A controlled public dispatch collaborator must expose
ownership and queued acquisition. While an operation is queued behind startup
recovery, observe that it holds no conflicting database locks, then allow real
`WorkflowRequests.recover` to finish and transfer dispatch. Correlate exact
backend identities and database blockers if exercising the cycle. Include an
ordinary one-way database serialization control and cancel the selected focused
receipt while dispatch is queued to prove transactional eligibility revalidation.
Exercise ordered claim as well as yield, early synchronous reentry refusal,
competing claims, and reopen inspection of unchanged refusal state or one durable
acknowledgment. Calling only an acknowledgment inside caller-acquired dispatch
cannot prove the enclosing order. These discriminating tests require actual
PostgreSQL observations without timeout-based verdicts; production wiring remains
assembled verification.

#### Signal ownership and commitment boundary

Use the Journal's existing [SessionPeer](src/postgres/session-peer.ts) connection
for the whole asynchronous write transaction. Its current synchronous protocol
does not yet implement this behavior. Acquire exclusive ownership before the
first await; refuse concurrent acknowledgment and ordinary synchronous reads,
prepared statements, `record`, `finish`, `child` and `assertWriter` through
parent and child handles before FIFO I/O. Refuse entry during an existing
synchronous transaction. Do not queue synchronous calls.

Trusted Launcher composition owns external invalidation and supplies
`decision.signal`; Coordination observes it together with the peer lifetime
signal. Already-aborted entry rejects without damaging a healthy peer. During
ownership, abort latches revocation before reentrant callbacks and prevents
further statements. Root close invokes teardown; child close remains non-owning.
Normal validation failure rolls back asynchronously and awaits the reply before
releasing ownership. Transport uncertainty or failed rollback retires the peer
and preserves both original and cleanup failures.

Await BEGIN, the existing project advisory lock, receipt/run locks, validation
and mutations separately. Check signals before each statement and immediately
before separately dispatching COMMIT. Abort observed before dispatch prevents
commitment. After dispatch, abort, partial transmission or lost reply means an
uncertain outcome, even if the promise rejects. Validate an actual PostgreSQL
COMMIT result, distinguishing rollback from successful transport. An accepted
COMMIT acknowledgment establishes success; later cancellation cannot undo it.

On abort, terminate only the captured owned peer, await actual exit and settle
outstanding descriptor I/O before closing descriptors. Include local teardown in
promise settlement or expose its failure. Parent loss must also terminate the
peer independently of a blocked query. Peer exit is not proof of remote backend
settlement, released database locks, or stopped hosting-worker effects. Revoke
the Journal lifetime and use trusted stopped-worker confirmation through existing
recovery before replacement effects.

After uncertain COMMIT, retire the failed connection and use `reconcileYield`.
An ordinary snapshot miss cannot prove rollback while the old transaction might
still commit. Acquire the same serialization barrier and reread canonical history
after the prior transaction settles. Exact committed history wins even after
reclaim; confirmed absence leaves the prior committed receipt/attempt state intact
and requires normal fenced recovery before a fresh mutation. Never reconnect an
old Journal or blindly repeat yield. A committed yield must not become terminal
cancellation.

Testing must distinguish pre-dispatch cancellation during confirmed advisory-lock
and receipt-row waits, with cancellation and peer exit observed before releasing
the fixture blocker. After remote settlement, verify absence without losing child
success, pinned inventory, exact gates or sibling state. Exercise synchronous
reentry refusal, ordinary rollback reuse, parent loss, uncertain COMMIT in both
directions, conflicting replay and exact replay after reclaim. Use real retained
rounds and public resumed invocation inspection. Controlled capacity and transport
collaborators supplement actual PostgreSQL observations; they do not establish
production orchestration. Introduce no timeout, retry ceiling or other limit.

### Migration and evidence obligations

Any changed trigger, index or admission schema requires an exported successor
migration and a db-app composition/upgrade handoff. Preserve existing migration
IDs and digests. Drain and reconcile hosted writers before policy activation;
all participating Hosts must enforce the new fences. Cutover preserves SQLite
and verifies imported identities, event order, approvals, artifacts and unfinished
positions before PostgreSQL writes. Fresh-schema declarations do not prove upgrade
or reopen safety.

The Coordination regression must first distinguish the defect by admitting a
distinct queued scoped Plan receipt while Refine remains unfinished. Subsequent
real PostgreSQL observations must cover durable ordering and waits across reopen,
competing exact claims, stale writers, worker loss, isolated answers and
cancellation, real retained rounds and pinned inventories, acknowledgment/reclaim
and resumed invocation inspection, nested child recovery and staging barriers.
Standalone SQLite regressions preserve project writer exclusion and sequential
children. Contract-shaped Workflow fixtures establish this owned persistence
seam; active production Refine, browser behavior, migration composition,
independent review, CI, deployment and live MCP observations remain separate
assembled evidence. Skipped database assertions establish none of those claims.

## Standalone writer and child sessions — CO-21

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
