# Coordination plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Own one authoritative store per verified repository. Standalone SQLite retains
one sequential active task and project writer. A project assigned to the hosted
platform uses PostgreSQL after an explicitly verified cutover. In that store,
atomically classify and admit a request as either a standalone hosted task or a
project-exclusive invocation. A hosted task has a unique active logical task
identity within the project and an exclusive fenced writing lease for its own
execution. Replaying a receipt is idempotent. A different request for the same
active logical task or for an incompatible lane is refused without creating a
request. Plan, Architect, inventory Run and refinement reserve the exclusive
lane from admission through completion, including approval waits and sequential
children. Completing a child cannot release the parent reservation. A waiting
task retains its admission and gate while a Host claim can be released.

Allocate and fence admission, task claims and the staging integration lease in the
same PostgreSQL authority. Claims and fences are valid across processes and
containers. Cancellation, recovery, questions, evidence and terminal outcomes name
the exact execution and receipt. Loss of a fence prevents further effects and the
replacement first reconciles uncertain upstream effects. Restart recovers only
the affected execution. Keep the authoritative journal append-only and use
project and execution scoped cursors for authorized observations. During rollout,
drain existing hosted writers, preserve their receipts and journals, and activate
the new admission policy only after all participating Hosts can enforce it.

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

## Required-check contribution on the original receipt

The following obligations state intended behavior for #821. Their declaration
alone does not establish implementation, migration safety or demonstrated recovery.
They extend the existing public persistence and fenced assignment boundary; they
do not admit a separate task for a required check or enable fixture bindings.

Retain each required-check contribution against the original feature receipt,
its verified project and logical execution. Preserve the exact candidate identity,
captured authority, accountable owner and selected activity, resolved check
identity and parameters, admitted provider and runtime identities, opaque fixture
provenance, attempt identity and ownership fence, complete artifact references
and outcome. These are retained observations of the actual assignment and check,
not mutable replacements for captured acceptance or Git-owned content. Fixture
provenance is an opaque identity, not credentials or authority to provision or
bind a fixture. A changed candidate, authority or resolved check context cannot
silently reuse an earlier result as applicable evidence.

Use the existing PostgreSQL authority containing
`arcnexus_coordination.workflow_requests`, `runs` and `events`. The trusted Host
writes admission and assignment ownership through Coordination; the check caller
records its contribution through the public fenced persistence boundary.
`WorkflowRequests.submit`, `claim`, `bind`, `settle` and `recover` retain their
receipt lifecycle responsibilities. Extend that boundary with callable,
contract-shaped contribution inputs and retained-result reads rather than
requiring consumers to write tables or synthesize journal observations directly.
Do not treat the current receipt-level `settle` operation alone as proof of
required-check outcome fencing.

Atomically validate the original receipt and execution, exact retained check
context and current attempt ownership before accepting an outcome. Commit the
accepted outcome and its canonical observation together. Reject stale ownership,
mismatched context and duplicate completion before they can create another
accepted outcome or authorize continuation. A replay may expose an already
acknowledged result but must not constitute another completion or continuation
authorization. Preserve valid fenced completion and leave sibling executions,
claims, gates and evidence unchanged. Coordination records eligibility facts;
[Workflow](../workflow/contract.md) owns the decision to advance under captured
acceptance. A successful check contribution does not itself complete the feature,
release a parent reservation or replace independent review.

Reopen isolated real PostgreSQL persistence after worker loss through the normal
public lifecycle. Confirm departed ownership from retained identity, not elapsed
time, and reconcile uncertain check effects and outcome acknowledgement before
replay. Recover the retained contribution on the same receipt and logical
execution. Release or replace only the affected Host claim while preserving
admission, any parent project-exclusive reservation, original acceptance and
complete evidence. A contribution committed before acknowledgement remains
discoverable; an uncertain or uncommitted outcome cannot be promoted to success.
Historical failed and interrupted attempts remain attributable after recovery.
No operator database repair, replacement receipt or separate recovery store is
part of this path.

Preserve the existing crash boundaries: proposals precede their questions,
complete answers precede resumption, and checked-edit acknowledgement follows its
checkpoint. `Journal.child` shares its ancestor's writer; `Journal.finish`
records child completion before Workflow advances the parent. Preserve issue,
branch, PR, answer and activity identities across attempts.
[Execution](../execution/contract.md) remains responsible for filesystem and
checkpoint reconciliation and observing uncertain external effects before replay.
Reports remain derived from retained records and complete external artifacts;
databases and bulk transcripts stay outside maintained source.

Validate persisted contribution records and their relationships before exposing
them as applicable evidence. Apply any necessary schema migration through the
existing migration mechanism, preserving historical receipts, events and unfinished
positions. Missing historical contribution fields must not be fabricated or
backfilled as a successful check. A declaration or migration passing without
reopened-store observations does not prove restart safety.

Before downstream consumer work begins, supply an independently verified callable
contribution with documented public inputs, retained-result shape and fixture
usage, exact candidate and captured check identities, retained intended failing
regression and corrected passing result, applicable captured checks and complete
reviewable supplier evidence. Exercise real isolated PostgreSQL through the
public boundary, including stale and duplicate submissions, valid completion,
sibling isolation, worker loss and claim release. Contract-shaped fixtures can
prove this supplier boundary without a completed higher-level consumer; assembled
consumer behavior and live inference require their own evidence. Introduce no
additional admission lane, scheduler, evidence store, timeout, retry budget,
content ceiling or paging requirement.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| CO-1 | A fresh project initializes one authoritative backend. Every admitted execution and lease uses the same authoritative store. |
| CO-2 | A conflicting standalone, project-exclusive or duplicate logical task writer is refused with the active identity. No duplicate or incompatible request is created. |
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
| CO-21 | Refinement, phase and task sessions retain the project-exclusive reservation through phase transitions and approval waits. A competing invocation is refused while the reservation exists and a finished child cannot release it. |
| CO-22 | Restart during a phase, approval pause or goal restores its exact logical identity, proposal and first unfinished position. Completed phases and goals are not repeated, and the next fresh round captures the new inventory. |
| CO-23 | Approval names the exact baseline and content. Missing, unknown or mismatched approval cannot advance the cursor. A safe runtime change records its identity and reconciles uncertain effects before continuation. |
| CO-24 | A subscriber receives persisted observations in order while work is running. Restart preserves the observed prefix, model transition, correlations and complete artifact references without a competing log store. |
| CO-25 | Live and final time/token/profile summaries reconcile to retained records. Missing provider usage remains unknown, cost estimates retain their pricing basis, and later assessments receive the measured findings. |
| CO-26 | Distinct admitted hosted tasks may hold different execution leases at the same time. Competing claims on the same execution yield one writer. A stale writer cannot continue and its recovery preserves sibling executions. |
| CO-27 | A verified import preserves event identities, pending approvals and unfinished positions. A mismatch leaves cutover unavailable and the original store available for recovery. |
| CO-28 | Two hosted tasks waiting or running in one project retain distinct receipts and cursors. Answering, cancelling, reconnecting to or recovering either one leaves the other task’s gate, journal, claim and outcome intact. |
| CO-29 | Public persistence regressions retain the exact required-check candidate, captured authority, owner/activity, resolved check identity, admitted provider/runtime, opaque fixture provenance, attempt ownership, complete artifact references and outcome against the original feature receipt. |
| CO-30 | Real isolated PostgreSQL persistence atomically refuses stale and duplicate required-check outcomes before continuation can be authorized, preserves valid fenced completion and leaves sibling executions unaffected. |
| CO-31 | Reopening real isolated PostgreSQL after worker loss recovers the required-check contribution and reconciles uncertain outcomes and claim release on the original receipt while preserving admission, parent reservation, original acceptance and complete retained evidence. |
| CO-32 | Before downstream consumer work, the required-check contribution is publicly callable with contract-shaped inputs and has documented intent, retained intended red and corrected green, applicable captured checks and independently verified reviewable supplier evidence. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

CO-14, CO-19
