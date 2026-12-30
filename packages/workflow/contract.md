# Workflow plugin contract

Stage: **proposed**. The [registry](../../docs/interface/registry.yaml) records its status.

Workflow owns the ordered execution of one goal through the task lane. The
[Commands SDK](../commands/contract.md) submits structured input and receives
progress and outcomes. [Direction](../direction/contract.md) authors and revises
the plan. Workflow executes the component's complete captured sequence for each
new milestone and passes outcomes back to their owning services.

| Diagram step | ArcNexus boundary |
| --- | --- |
| Assignment, Plan and Checklist | The Director Agent establishes a plan through Direction and the [plan template](../../.arc/architecture/plan-template.md). Coordination persists accepted checklist and position. |
| Research, Document, Design and Implement | Workflow advances through the captured component sequence. Research runs through a separate authorized request and returns to its caller. [Agent](../agent/contract.md) uses Execution to run the selected activity in its captured scope. |
| Review | Steward self-review routes local repair within its milestone. [Verification](../verification/contract.md) obtains the final independent verdict from [Reviewer](../reviewer/contract.md); a valid rejection returns to Direction. |
| Release and Updates | [Delivery](../delivery/contract.md) performs the host-owned staging integration and returns its observation. Workflow records the outcome through Coordination. |
| Logs and Report | Coordination retains task position, observations and evidence references. Commands forwards progress and results to the caller. |
| Agent Registry, Standards and Contracts | [Team](../team/contract.md) resolves eligible stewards. [Architecture](../architecture/contract.md) resolves captured standards and contracts. |

Each accepted engineering plan records a graph version with the source
revision, original milestone identities, previous version, additions,
affected nodes and cause in the same journal entry. Positions identify accepted
nodes explicitly. Recovery checks identity and predecessor closure before
resuming. Readiness considers stable dependencies and active exclusive
resources across independent nodes. It does not grant an agent slot or
permission to share a writer.

`run(input, observer, signal)` drives the canonical admitted task lifecycle.
For engineering, acquire the issue and task integration branch before
activating the Director. Capture the strategy once. Dispatch ready milestones
by stable identity. Each runs its own complete sequence in order, including
evidence-backed no-change outcomes. Mandatory contribution checks follow
self-review. Run assembled verification and independent council review in
parallel. A complete passing checklist and unanimous council decision are
required before Host
integration. Execution enforces confinement, checkpoints and cancellation;
Coordination retains state.

Command and query refusals and failures return exact diagnostics and retained successful
receipts to the caller. A same-owner check or self-review finding rewinds within
the accepted milestone to the earliest activity that must change:
documentation for intent, testing for the assertion, or implementation for code.
Persist the rewind before activation, retain unaffected evidence, and rerun the
affected downstream activities and checks. The host validates the target against
the milestone's captured sequence and activity map. A local repair
cannot change ownership, acceptance or capabilities, add a milestone, or invoke
Direction. An escalation for missing information or invalidated assumptions,
a delegated foreign contract change, and a valid final independent rejection
reach Direction with affected criteria and evidence.

Compare a repeated diagnostic with its relevant inputs and checked progress.
Distinct failures or changed inputs can continue correction. An unchanged failure
without progress retains an actionable hold or explicit escalation before another
identical automatic attempt. Research is an optional inbox contribution when
knowledge is missing; it is never a mandatory repair step. Complete answers and
edit receipts survive rewinds and restart.
A requested activation, selected by its captured declared activity ID, returns
its complete result to the originating activity without advancing the assignment.
New supplier and distinct correction assignments start at
position zero. Resume preserves the recorded binding and progress. A validated
approved adoption checks the completed prefix and affected pending work before
changing a bound sequence; an incompatible change holds at the adoption boundary.
Admitted assignments and historical outcomes retain the workflow under which
they were recorded.

Human approvals concern objectives and architecture. Unavailable external
prerequisites retain observable holds. Ordinary technical correction, sequencing
and authorized staging delivery introduce no human approval gate.

`inspect` uses the Agent and Architecture request builder without admitting a
workflow. An accepted staging result closes the task. Cancellation and blocking
gates preserve the observed position and evidence.

`task plan` uses the same cancellation, clarification, evidence and delivery
boundaries. [Planner](../planner/contract.md) assesses the standing inventory,
evaluates a human objective, or recommends objectives from captured
documentation. Surface missing project setup before starting Plan. Workflow
retains the objective decision and resumes the same Plan's alignment activity with the
authorized wording. It sends the exact journaled changes through Execution,
independent review and staging. A rejected Planner candidate returns its
findings to Planner. Only changes to objective authorization reopen human
review. A standing goal can use an independently reviewed check-only candidate
when the staging tree remains byte-identical.

`architecture update` assesses through the explicitly selected Architecture Agent.
A journal observation identifies the admitted Architect execution and its
captured revision before the assessment starts, including runs that stop early.
A no-change assessment completes at its captured revision. For a change,
present Architect's own exact batch and any required missing capability for the
initial human approval. Before approval, retain drafts and evidence. A decline
at this stage ends the assessment without a delivery work record, branch or review record.

After Architect approval, establish the parent work record and branch, apply the
approved Architect files through the trusted Host, and retain their actual
commit. Guide-only candidates proceed to the applicable checks and independent
review without engineering assignments. Only a missing capability needed for the
next architecture revision invokes Task Run. A capability-only request retains
the unchanged approved baseline. Director creates and sequences assignments
from that checkpoint. Each steward with contract changes has a
separate exact human approval during its own assignment. After approval the
Host applies and commits that steward's batch. Its dependent implementation
and subsequent assignments start from the current committed checkpoint.
Unavailable bindings stay pending until the Host validates implementation and
adopts them. Block dependent work that requires a pending binding.

Preserve one Architect timeline, one work record, one work branch and one
staging review record for combined delivery. Record each approval, Host application, checkpoint,
steward activity and adoption separately. Keep earlier committed work when a
later gate needs revision or is declined. A declined required batch holds
dependent work and integration while its scope is resolved. Resume at the first
unfinished assignment or gate and reconcile uncertain effects. Ordinary
implementation repair within approved intent retains its applicable approval.
Changed exact bytes or original checkpoint require a new review of the
affected batch.

Reload context, Team, capabilities and completion requirements together on
validated adoption. A deployed executable or handler does not replace the
required implementation evidence for the candidate. Revalidate pending work and
affected evidence while retaining original acceptance, answers and checkpoints.
Before independent review, require ownership provenance, all required owner
approvals and all required Architect checks on the assembled candidate.
Deliver the combined candidate before the following Run phase.
A revision request returns the same execution to assessment and retains the
previous proposal and feedback. An explicit file draft starts with exact batch
preparation. Approval continues without a separate application confirmation.

`refine(directory, rounds, observer, signal)` drives Plan, Architect and Run in
order for each requested round. The default count is one. Run captures the
verified priority-ordered inventory after the first two phases and invokes the
Director for every goal regardless of existing passing measures. Every new round
reassesses guides and consumes prior results; no-change assessments remain valid.
Use the existing Coordination store across sequential phase and goal sessions.
Standalone refinement and explicitly project-exclusive invocations retain their
reservations through phase transitions and approval waits. Completing a child
cannot release an ancestor's reservation.
Restart resumes the same invocation and first unfinished position without duplicate
issues, edits or PRs. Runtime updates may be adopted only at a recorded validated
safe boundary, with uncertain effects reconciled before continuing. The same
lifecycle streams complete host/provider observations through Commands and records
timing and reported usage overall and per profile. Later Plan and Architect
assessments consume these measurements to optimize useful outcomes, reliability
and attributable cost without adding quantitative work limits.

Independent hosted Plan, Architect, explicit task Run, inventory Run and
refinement invocations may overlap under separate [Coordination](../coordination/contract.md)
admissions. Each retains its own receipt, execution identity, captured inputs,
workspace, fenced writer and evidence. Each phase uses its existing lifecycle.
A hosted Run may advance ready independent milestones concurrently under
separate ownership fences. Each milestone's activities remain sequential.
Inventory goals retain their pinned priority order and respect dependencies.
Standalone SQLite work remains sequential.

Use Coordination's durable eligibility and ready-receipt ordering, including
priority inheritance for focused prerequisites. An unanswered hosted approval
releases worker capacity and retains the exact receipt, phase, gate, baseline,
proposal and cursor. Apply an answer only to the addressed gate. Commands
exposes each receipt's priority and its applicable capacity, dependency,
approval, yielded background and guarded publication waits.

When eligible higher-priority work contends for its worker, background
refinement yields at the next completed phase or goal boundary. Reconcile the
effects and persist the completed boundary, checkpoint and first unfinished
position before releasing the fenced claim. On recovery or resumption, use the
same receipt and retained round, phase, goal and activity positions, pinned
inventory, completed outcomes, checkpoints, proposals and complete answers.
Reconcile uncertain effects before continuing so interruption on either side of
the durable boundary cannot duplicate an effect. A supplier, repair or retry
uses the execution's existing sequencing and retained history. Completing or
cancelling one invocation cannot advance another.

If staging advanced while work was suspended, refresh affected pending work and
its evidence while preserving the original capture, accepted criteria and
completed history. Retain completed observations and approvals whose inputs
and authority still apply. Workflow routes a stale staging basis or conflict
back to the accountable owner and retains valid receipts. A changed assembled
tree or staging basis requires fresh affected verification and an applicable
independent verdict before publication through Delivery's guarded publisher.

## Project and task loops

Idea refinement, scaffolding, project instructions and specialized skills shape
the authority for future tasks. The outer MVP plan names purpose, objectives and
success measures, and constraints and failure measures. A task uses those captured
inputs to produce its Focus, ordered milestones and checklists with acceptance
references through the [plan template](../../.arc/architecture/plan-template.md).

Each milestone updates the recorded plan and evidence. Review findings can send
work back to Direction within the same task. Verified staging integration closes
the task. The architect can use the observations to refine the next goal and
guidance. Production release and verification of a published MVP belong to the
separate [release boundary](../release/contract.md).

On a confirmed failed staging check, Workflow records the landed revision and
the Delivery evidence and invokes Direction inside the originating task.
Direction assigns the accountable repair while preserving the original goal,
accepted criteria and completed observations. The correction follows ordinary
steward verification, independent review and guarded delivery. An unchanged
failing diagnosis with unchanged relevant inputs leaves a named hold. An
inventory Run or refinement retains its cursor while the staging delivery
remains unresolved.

A production incident admitted by Release invokes Direction through the same
task path with production-outage priority, the original goal and the release
and failed-check evidence. The incident can prepare and verify a staging
correction. Completion of the engineering correction does not satisfy the
production incident until Release observes the approved corrective publication
and its passing production checks. New production effects still require the
maintainer's normal authorization.

### Collaboration progress and resume

Use the same templated work, comment, commit and review records for admitted
Plan, Architect, tasks, goal runs and refinement children that produce
collaboration effects. Keep one work and review identity per existing delivery
lifecycle. Record a progress update for a confirmed contribution, a handoff or
repair that changes the next action, and a material hold or decision. Use the
responsible agent's intent, confirmed commit descriptions, affected criteria,
observed checks, unresolved questions and next accountable action. Link the
actual commits when present. Ordinary model messages and individual tool
events stay in the journal; a progress comment derives from a durable workflow
event.

On restart or handoff provide the receiving agent with the original acceptance,
current assignment, latest confirmed commits, decisions and applicable check
evidence, open work and next action from the same authorized work and journal
records. Supply reusable references and their provenance through the existing
Agent context and reads. Resolve the execution cursor from the journal and use
authored prose to explain it. Retain these observations even if a provider
update is pending.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| WFL-1 | Commands submits a task, and Workflow invokes the Director, preserves each selected contribution and its complete captured sequence across interruptions and supplier returns, executes it in full, then invokes the final Reviewer and authorized host integration through their existing boundaries. |
| WFL-2 | A supplier request or rejected verdict goes to Direction. The recorded revised plan controls what Workflow executes next. |
| WFL-3 | Conflicting standalone or project-exclusive admission and duplicate active logical task identities are refused. Eligible focused Plan, Architect and task Run receipts can all complete while the same independent hosted background receipt remains unfinished. An unanswered hosted approval releases the worker while preserving its exact gate. Cancellation retains progress and evidence for the addressed invocation through the existing Execution and Coordination services. |
| WFL-4 | Inspecting an actor and activity creates no admitted task, workflow state or activation. |
| WFL-5 | A correction that resolves a compiler error and exposes a different assertion failure returns the exact new finding to the accountable activity. Local rewinds remain within its milestone and preserve original ownership and acceptance without another Director call. |
| WFL-6 | A repeated unchanged diagnostic with unchanged relevant inputs holds or explicitly escalates before another identical correction. Human approvals concern objectives and architecture. Unavailable external prerequisites retain named holds. |
| WFL-7 | Self-review rewinds to the earliest affected sequence activity; after repair only affected downstream activities and checks replay, with prior receipts and complete answers retained. |
| WFL-8 | Architect delivers required implementation and approved architecture through the canonical task lifecycle before Run captures it. A candidate cannot approve or activate its own authority. |
| WFL-9 | Each refinement round assesses Plan and Architect and invokes Direction for every goal in the verified inventory in priority order. A restarted phase or approval pause resumes the same invocation without repeating completed outcomes. |
| WFL-10 | Three consecutive live rounds assess every captured goal and show approved guide improvement, a useful staged implementation and later consumption of prior findings. Justified no change is valid. Operator state repair, bypassed checks or uncontrolled aborts break the streak; execution-path changes restart qualification. |
| WFL-11 | An approved architecture update can advance the next activity in the same run after implementation availability and retained-work validation. No parallel lifecycle, candidate-side approval or historical evidence rewrite participates. |
| WFL-12 | Formal sequence checks follow self-review. Route attributable failures to local repair and combine failed project checks with council findings for Direction. Stream the entire lifecycle and expose time, token and profile cost to refinement. |
| WFL-13 | A pending Architect review resumes after restart. Revision feedback produces a freshly reviewable batch within the same execution. Approval of that batch continues to the next authorized stage without a separate application confirmation. |
| WFL-14 | The Architect approval and committed application occur before Director activates for assignments. Each affected steward receives a separate exact human approval. Its approved file commit precedes dependent work. Decline at the initial Architect gate creates no delivery work or review record. |
| WFL-15 | The issue and central integration branch precede the Director. Preserve one work record, staging review and Architect timeline through approvals, retries and restart. Declined batches or failed required checks block integration and preserve earlier checkpoints. |
| WFL-16 | Independent hosted Plan, Architect, explicit task Run, inventory Run and refinement retain separate receipts and any associated graphs, work records, questions, checkpoints and staging reviews. Within a hosted Run, ready independent nodes can overlap under separate ownership fences. Preserve completed nodes on revision and recover by identity. Under higher-priority contention, background refinement persists a reconciled completed phase or goal boundary before yielding and resumes the same receipt at the first unfinished position with its pinned inventory and complete answers. Staging movement refreshes affected pending work and evidence while retaining still-applicable completed observations and approvals. A project with milestone timing records the original submission and one deadline per dispatched node. Include setup, waits, repairs, Reflection, verification and integration. Charge final delivery to the last milestone. Abort all activity on the first expired deadline and retain that outcome across worker recovery. Activities within a node, dependent goals and standalone work remain sequential. |
| WFL-17 | A failed landed staging check reaches Direction on the original invocation and a production incident reaches Direction with release evidence. Each correction receives applicable verification and independent council review together before integration. |
| WFL-18 | Documentation activates first when declared first, even when existing guidance already covers the assignment. Its no-change evidence and mandatory checks precede Testing. A requested Research activation leaves the position intact. Rewind and restart use the retained sequence; a new corrective assignment starts at its first position. |
| WFL-19 | A resumed steward reads the original acceptance, confirmed commits, decisions, failed and applicable passing checks, and next action from retained records. Replaying the same workflow event creates no duplicate progress comment. |
