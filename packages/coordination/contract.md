# Coordination plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Own one authoritative store per verified repository. Standalone SQLite retains
one sequential active task and project writer. A project assigned to the hosted
platform uses PostgreSQL after an explicitly verified cutover. In that store,
atomically classify and admit independent hosted tasks, Plan, Architect,
inventory Run and refinement in receipt-scoped lanes. Each admission retains
its own receipt, captured inputs and immutable admitted base, workspace and
evidence. A hosted task has a unique active logical task identity within the
project and an exclusive fenced writing lease for its own execution. Replaying
a receipt is idempotent. A different request for the same active logical task
or for an incompatible lane is refused with the active identity and creates
no request. An explicitly project-exclusive invocation keeps its reservation
through completion, including phase transitions and approval waits. Completing
a child cannot release an ancestor's reservation. Standalone sessions retain
the same sequential writer and reservation semantics.

Persist admission order, priority with its trusted provenance, focused
prerequisite lineage and eligibility on the hosted receipt. For available
worker capacity, select the earliest admitted eligible receipt in the highest
eligible priority class. Authorized production outage work precedes focused
work, which precedes background work. Only trusted admission can assign
production outage priority. A focused prerequisite inherits the priority of
its originating feature. Priority grants no execution or publication
authority. The same durable eligibility and ordering govern dispatch, atomic
Host claims and retries, including under contention.

An unanswered approval releases the worker claim and retains the exact
receipt, admission, gate, baseline, proposed content and cursor. An answer
applies only to that gate. A dependency wait leaves independent ready receipts
eligible. Record priority and applicable capacity, dependency, approval,
yielded background and guarded publication waits on the exact receipt.
When Workflow yields background work at a completed phase or goal boundary,
retain the reconciled boundary, checkpoint and first unfinished position
before releasing the fenced claim. Resume that receipt with its pinned
inventory and retained journal. Preserve complete answers, completed child
outcomes and acknowledged effects. Staging integration uses the guarded
publisher and its serialized lease.

Allocate and fence admission, task claims and the staging integration lease in the
same PostgreSQL authority. Claims and fences are valid across processes and
containers. Cancellation, recovery, questions, evidence and terminal outcomes name
the exact execution and receipt. Loss of a fence prevents further effects and the
replacement first reconciles uncertain upstream effects. Restart recovers only
the affected execution. Keep the authoritative journal append-only and use
project and execution scoped cursors for authorized observations. During rollout,
drain existing hosted writers, preserve their receipts and journals, and activate
the new admission policy only after all participating Hosts can enforce it.

For a pre-dispatch staging recovery, bind the original receipt and its exact
generation to the verified continuation checkpoint and approved Host deployment.
Atomically persist the continuation binding before reopening the receipt.
Assignment, claim and restart resolve the same effective revision and runtime
from that binding. Preserve original receipt provenance, execution, activity
cursor, prior observations and approvals. Stale submissions, active writers and
unreconciled effects cannot replace the binding or create another writer.

Hosted cutover requires quiescing the SQLite writer, preserving the source
store, and verifying the imported project identity, event sequences, approvals,
artifacts and unfinished positions before enabling PostgreSQL writes.
Read-only journal access creates no store or execution row.
Persist the plan, position, gate answers, requests, escalation, attribution,
outcomes and evidence references. A goal id is the digest of its full text.
A round and inventory entry identify a fresh logical task; attempts share that
task identity. Retain issue and checkpoint identities and the last committed
activity position in the same journal.
Transactional writes reject stale versions and are idempotent for identical content.
Events are append-only observations. Git owns revisions, and reports are derived
from retained records. The project database supplies the canonical live timeline,
including ordered identities, timestamps, correlations, and complete host and
provider observations. The database is the only authority for durable project
records outside Git, including receipts, evidence bytes, and improvement
proposals. Temporary project files and disposable copies of immutable evidence
may support execution. Their absence does not affect retrieval or recovery. Read-only subscribers can follow persisted events
without another store or competing writer for the same execution. Record approved model transitions and the version
used by each activation; a restart reconciles an interrupted transition before work.
Derive live and final elapsed-time, reported-token and attributable-cost summaries
from these records overall and by profile, component, activity and phase. Preserve
unknown measurements and pricing provenance instead of inventing zero or billed cost.
Planner and Architect consume the measured findings in subsequent assessments.

The runtime persists structured agent-authored plan content. The committed plan is
a deterministic render. Retain authored evidence, including failed or unavailable
checks, in the project database. Expose the project history, evidence catalog,
improvement proposals, and complete artifacts through project-scoped Data SDK
reads and authorized read-only analytical relations. Accept caller-selected ranges. Project history search shows current recorded
outcomes and preserves earlier waits in their timelines. A verified cutover preserves
original bytes and citations and does not depend on a previous worker mount. The first build applies
no automatic per-goal cache threshold. Record one terminal outcome and retain the
last committed position for restart inspection. Observe an uncertain upstream effect
before attempting it again. Record pending and completed Reflection for each
reflected contribution. Resuming the same Reflection preserves its evidence
position and avoids duplicate proposals.

Persist refinement identity, requested round count, phase, approved proposal and
per-goal cursor in the same store. Phase and goal task identities remain distinct;
attempts reuse their task identity. Pin the goal inventory when Run begins, retain
it for that round, and refresh it after the next Plan and Architect phases.
A restart reads completed outcomes before claiming unfinished work and resumes
without replaying completed phases. Record human approval against exact content
and baseline, retain a pending decision without assuming approval, and reconcile
uncertain external effects before replay. Runtime adoption at a safe boundary
records the validated runtime identity and preserves original task evidence.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| CO-1 | A fresh project initializes one authoritative backend. Every admitted execution and lease uses the same authoritative store. |
| CO-2 | A conflicting standalone, project-exclusive or duplicate logical task writer is refused with the active identity. No duplicate or incompatible request is created. An eligible independent hosted Plan, Architect, task Run, inventory Run or refinement can be admitted while another independent hosted receipt is unfinished. Each retains its own captured inputs, workspace and evidence. |
| CO-3 | `put` with a stale `expectedVersion` fails and leaves the entity unchanged. |
| CO-4 | Re-`put` of identical content for the same id is idempotent: one row, one event. |
| CO-5 | Every status literal in the store's vocabulary is reachable by at least one transition and consumed by at least one reader; an unused literal fails this scenario. |
| CO-6 | A cancelled run records one terminal event and one terminal entity state; reports show one outcome. |
| CO-7 | `report` output is computed from entities and events; deleting every derived artefact and re-reading produces the same result. |
| CO-8 | No stored record duplicates a Git fact: changing the branch head does not stale any stored revision field, because none exists beyond ids and digests. |
| CO-9 | A foreground human answer is evidence against the open gate. Continue from the recorded position without replaying an uncertain operation. |
| CO-10 | A request that names existing accepted work links to it and preserves owner and acceptance; it creates no duplicate milestone. |
| CO-11 | A fresh worker discovers and reads complete project evidence through scoped analytical relations without a previous worker mount. Evidence reads accept caller-selected offsets and ranges without application-imposed file-size or response-chunk caps. |
| CO-12 | Measures are recorded per milestone; a milestone closed without measures is a validation finding, not a silent zero. |
| CO-13 | `planRender` is deterministic: the same store state produces byte-identical plan output, so plan changes review as diffs. |
| CO-15 | Reopening the store after an abrupt process exit yields the last committed position. Resume reconciles uncertain provider effects before replaying an activity, without operator repair. |
| CO-16 | A normal observation of retained task position is sufficient to diagnose an interruption. No alternate recovery workflow is required. |
| CO-17 | The same goal text always resolves to the same goal id, and a single-character change produces a different id; a 4,000-character goal still resolves to one digest and one plan file. |
| CO-18 | A hand-edited committed plan is reproduced away by the next render, and a render that disagrees with store state is reported rather than trusted. |
| CO-20 | An escalation is stored as an `escalation` entity carrying its reason, goal identity, plan revision, open steps and evidence references; it reads as one owner waiting on another, is replayable as a directive input, and resolving it closes the entity without rewriting the goal or its acceptance. |
| CO-21 | Standalone and explicitly project-exclusive invocations retain their reservations through phase transitions and approval waits. Conflicting admission is refused, and a finished child cannot release an ancestor's reservation. An independent hosted receipt waiting for approval releases its worker and retains its exact gate and cursor. Competing claims select authorized outage work first, then focused work including inherited prerequisites, then background work, by earliest admission among eligible receipts in each class. A blocked earlier receipt does not prevent a later eligible claim. Only the current fenced writer can proceed or resume the addressed execution. |
| CO-22 | Restart during a phase, approval pause or goal restores its exact logical identity, proposal and first unfinished position. Completed phases and goals are not repeated, and the next fresh round captures the new inventory. |
| CO-23 | Approval names the exact baseline and content. Missing, unknown or mismatched approval cannot advance the cursor. A safe runtime change records its identity and reconciles uncertain effects before continuation. |
| CO-24 | A subscriber receives persisted observations in order while work is running. Restart preserves the observed prefix, model transition, correlations and complete artifact references without a competing log store. |
| CO-25 | Live and final time/token/profile summaries reconcile to retained records. Missing provider usage remains unknown, cost estimates retain their pricing basis, and later assessments receive the measured findings. |
| CO-26 | Distinct admitted hosted tasks may hold different execution leases at the same time. Competing claims on the same execution yield one writer. A stale writer cannot continue and its recovery preserves sibling executions. |
| CO-27 | A verified import preserves event identities, pending approvals and unfinished positions. A mismatch leaves cutover unavailable and the original store available for recovery. |
| CO-28 | Two hosted tasks waiting or running in one project retain distinct receipts and cursors. Answering, cancelling, reconnecting to or recovering either one leaves the other task’s gate, journal, claim and outcome intact. |
| CO-29 | A staging recovery binding retains one receipt and execution, restores the same continuation after restart, and compares receipt generation and approved runtime before claim. Superseded callers, duplicate retry and unresolved effects cannot create another writer or discard history. |
| CO-30 | The Host records a required verification contribution on the existing receipt and run with the exact candidate, captured authority, owner, activity, command, input identity, provider, runtime, opaque fixture provenance and fenced attempt. No second task or fixture credential is created by this record. |
| CO-31 | PostgreSQL atomically refuses foreign, stale, released and duplicate completions. A valid completion retains outcome and artifact references without changing a sibling execution or advancing the receipt. |
| CO-32 | After worker loss, recover the assigned or completed contribution and reconcile uncertain completion before releasing or replacing an attempt. Preserve original acceptance, reservation and evidence. |
| CO-33 | Expose assignment, release, completion and scoped history through WorkflowRequests. Coordination contributes the schema migration and verifies predecessor and ledger continuity. Only the trusted workflow can resume after independent verification. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

CO-14, CO-19
