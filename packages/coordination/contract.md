# Coordination plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Own one authoritative store per verified repository. Standalone SQLite retains
one sequential active task and project writer. A project assigned to the hosted
platform uses PostgreSQL after an explicitly verified cutover. In that store,
atomically admit independent hosted Plan, Architect, explicit Run, inventory Run
and refinement invocations with distinct receipts and immutable admitted input
identities. Each hosted task has a unique active logical task identity within
the project and an exclusive fenced writing lease for its own execution.
Replaying a receipt is idempotent. A different request for the same active logical
task is refused with the active identity without creating a duplicate request.
An unfinished hosted invocation does not reserve the whole project against
independent admission. Each execution permits one activation at a time; its
children remain sequential. Completing a child cannot release a live parent's
writer or complete its invocation.

Persist hosted eligibility, trusted priority, FIFO ordering among equally eligible
work, exact pending gates and cooperative-yield state in the existing PostgreSQL
lifecycle. Trusted production-outage work takes precedence. An operator's scoped
Plan objective, Architect feedback or draft, or explicit Run goal and their
required suppliers are focused work. Refine and whole-inventory assessments are
background work. Eligible focused work and its required suppliers precede
background work; equally eligible work is FIFO. Approval and prerequisite
gates make work ineligible until their exact conditions are satisfied. Model labels
cannot grant priority or authority. Claim eligible work transactionally against
compatible capacity; lack of a worker retains the admitted receipt and wait reason
rather than losing the request or retaining an idle worker. Pending approval
preserves its exact proposal, baseline and cursor and independently releases its
worker. Expose canonical priority and wait observations from the same retained
records across restart, without another scheduler or competing state store.

If eligible focused work is ready and compatible capacity is occupied, Refine
persists and yields at its next completed phase or goal boundary only once
outstanding effects have been reconciled. Workflow decides that boundary;
Coordination persists eligibility and the continuation cursor and releases the
worker. An unfinished phase or goal is not a cooperative-yield boundary.
Continuation retains the same receipt and pinned inventory. If staging moved,
revalidate affected pending work and evidence before continuing, preserving
completed observations and exact approvals that still apply. Yielding neither
completes the invocation nor creates a new logical task.

Allocate and fence admission, task claims and the staging integration lease in the
same PostgreSQL authority. Claims and fences are valid across processes and
containers. Cancellation, recovery, questions, evidence and terminal outcomes name
the exact execution and receipt. Loss of a fence prevents further effects and the
replacement first reconciles uncertain upstream effects. Restart recovers only
the affected execution. Staging integration remains serialized per repository;
admission and priority confer no publication or production authority. Keep the
authoritative journal append-only and use project and execution scoped cursors
for authorized observations. During rollout, drain existing hosted writers,
preserve their receipts and journals, and activate the new admission policy only
after all participating Hosts can enforce it.

Hosted cutover requires quiescing the SQLite writer, preserving the source
store, and verifying the imported project identity, event sequences, approvals,
artifacts and unfinished positions before enabling PostgreSQL writes.
Any required admission schema, trigger or index change uses a successor migration
with a public identity and explicit composition and upgrade requirements for
db-app. Preserve earlier migration identities and digests. Verify upgrade and
reopen behavior through the public lifecycle; a schema declaration alone does
not establish restart safety.
Read-only journal access creates no store or execution row.
Persist the plan, position, gate answers, requests, escalation, attribution,
outcomes and evidence references. A goal id is the digest of its full text.
A round and inventory entry identify a fresh logical task; attempts share that
task identity. Retain issue and checkpoint identities and the last committed
activity position in the same journal.
Transactional writes reject stale versions and are idempotent for identical content.
Events are append-only observations. Git owns revisions, and reports are derived
from retained records. The existing journal and external artifacts supply the
canonical live timeline: ordered identities, timestamps, correlations and complete
host/provider observations. Read-only subscribers can follow persisted events
without another store or competing writer for the same execution. Record approved model transitions and the version
used by each activation; a restart reconciles an interrupted transition before work.
Derive live and final elapsed-time, reported-token and attributable-cost summaries
from these records overall and by profile, component, activity and phase. Preserve
unknown measurements and pricing provenance instead of inventing zero or billed cost.
Planner and Architect consume the measured findings in subsequent assessments.

The runtime persists structured agent-authored plan content. The committed plan is
a deterministic render. The store and external application artifacts remain the
durable evidence. Retain authored evidence, including failed or unavailable checks,
and expose complete artifacts by identity, with optional caller-selected ranges. The first build applies
no automatic per-goal cache threshold. Record one terminal outcome and retain the
last committed position for restart inspection. Observe an uncertain upstream effect
before attempting it again.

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
| CO-2 | Standalone SQLite refuses a competing project writer with the active identity. PostgreSQL independently admits hosted Plan, Architect, explicit Run, inventory Run and refinement with distinct receipts and immutable admitted input identities, including while Refine is unfinished. Receipt replay is idempotent; a different request for an active logical task is refused without creating a duplicate. Real competing-claim and reopen observations establish one current writer per execution, stale-writer refusal and recovery without sibling interference. |
| CO-3 | `put` with a stale `expectedVersion` fails and leaves the entity unchanged. |
| CO-4 | Re-`put` of identical content for the same id is idempotent: one row, one event. |
| CO-5 | Every status literal in the store's vocabulary is reachable by at least one transition and consumed by at least one reader; an unused literal fails this scenario. |
| CO-6 | A cancelled run records one terminal event and one terminal entity state; reports show one outcome. |
| CO-7 | `report` output is computed from entities and events; deleting every derived artefact and re-reading produces the same result. |
| CO-8 | No stored record duplicates a Git fact: changing the branch head does not stale any stored revision field, because none exists beyond ids and digests. |
| CO-9 | A foreground human answer is evidence against the open gate. Continue from the recorded position without replaying an uncertain operation. |
| CO-10 | A request that names existing accepted work links to it and preserves owner and acceptance; it creates no duplicate milestone. |
| CO-11 | Evidence reads honor caller-selected offsets and ranges. Complete artifacts remain readable without application-imposed file-size or response-chunk caps. |
| CO-12 | Measures are recorded per milestone; a milestone closed without measures is a validation finding, not a silent zero. |
| CO-13 | `planRender` is deterministic: the same store state produces byte-identical plan output, so plan changes review as diffs. |
| CO-15 | Reopening the store after an abrupt process exit yields the last committed position. Resume reconciles uncertain provider effects before replaying an activity, without operator repair. |
| CO-16 | A normal observation of retained task position is sufficient to diagnose an interruption. No alternate recovery workflow is required. |
| CO-17 | The same goal text always resolves to the same goal id, and a single-character change produces a different id; a 4,000-character goal still resolves to one digest and one plan file. |
| CO-18 | A hand-edited committed plan is reproduced away by the next render, and a render that disagrees with store state is reported rather than trusted. |
| CO-20 | An escalation is stored as an `escalation` entity carrying its reason, goal identity, plan revision, open steps and evidence references; it reads as one owner waiting on another, is replayable as a directive input, and resolving it closes the entity without rewriting the goal or its acceptance. |
| CO-21 | Hosted eligibility and ordering survive reopen: trusted production-outage work takes precedence. An operator's scoped Plan objective, Architect feedback or draft, or explicit Run goal and their required suppliers are focused work; Refine and whole-inventory assessments are background work. Eligible focused work and its required suppliers precede background work, and equally eligible work is FIFO. Exact approval and prerequisite gates prevent claims and retain canonical wait reasons without retaining workers; model labels grant neither priority nor authority. If eligible focused work is ready and compatible capacity is occupied, Refine persists and yields at its next completed phase or goal boundary only once outstanding effects have been reconciled. Workflow decides the boundary; Coordination persists eligibility and the cursor and releases the worker. An unfinished phase or goal does not permit an extra cooperative yield. Pending approval independently releases its worker while preserving its exact gate. Continuation retains the same receipt and pinned inventory; when staging moved, affected pending work and evidence are revalidated while completed observations and exact approvals that still apply are preserved. Sequential children, one activation per execution and all execution and staging fences remain enforced. |
| CO-22 | Restart during a phase, approval pause or goal restores its exact logical identity, proposal and first unfinished position. Completed phases and goals are not repeated, and the next fresh round captures the new inventory. |
| CO-23 | Approval names the exact baseline and content. Missing, unknown or mismatched approval cannot advance the cursor. A safe runtime change records its identity and reconciles uncertain effects before continuation. |
| CO-24 | A subscriber receives persisted observations in order while work is running. Restart preserves the observed prefix, model transition, correlations and complete artifact references without a competing log store. |
| CO-25 | Live and final time/token/profile summaries reconcile to retained records. Missing provider usage remains unknown, cost estimates retain their pricing basis, and later assessments receive the measured findings. |
| CO-26 | Distinct admitted hosted tasks may hold different execution leases at the same time. Competing claims on the same execution yield one writer. A stale writer cannot continue and its recovery preserves sibling executions. |
| CO-27 | A verified import preserves event identities, pending approvals and unfinished positions. A mismatch leaves cutover unavailable and the original store available for recovery. |
| CO-28 | Two hosted tasks waiting or running in one project retain distinct receipts and cursors. Answering, cancelling, reconnecting to or recovering either one leaves the other task’s gate, journal, claim and outcome intact. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

CO-14, CO-19
