# Direction plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Turn a goal and captured catalog into a Focus and a dependency graph of owner assignments using
the [plan template](../../.arc/architecture/plan-template.md). State purpose,
acceptance and dependencies. Select one declared contribution per node. The
Host resolves required capabilities through Team. A provided capability needs
no extra work. A missing delivery needs a named predecessor owned by its
provider. Service, build, validation and exclusive resource declarations never
create engineering assignments. Reject cycles and unknown edges. Preserve
proposal order among equally ready nodes and record the dependency order.
The host attaches each owner's complete sequence
from the approved component specification. The Director cannot select, omit,
reorder or independently dispatch activities in that sequence. Use [Team](../team/contract.md)
to query eligible stewards and resolve supplier ownership from the captured
project and task position. Direction remains responsible for plan order, reuse of
accepted work and escalation. After plan acceptance, or initial Architect
approval under the Architect workflow, Direction uses Collaboration to find or
create the hosted issue for the parent task identity, then passes the issue to
Execution for workspace preparation. The Director model remains read-only. Choose one
accountable owner per milestone. A request for a change to another component's
public contract links qualifying accepted work or places that owner's complete
supplier assignment before the dependent. Carry forward the required observable
change, criterion and evidence. The owner controls its internal implementation
and receives any existing contract approval gate. A request for information uses
the authorized inbox and returns the complete recorded reply to the requester. Execute the
sequence in the requesting execution's lane. Independent admitted hosted
executions each retain a separate plan, position, issue and acceptance. Reuse or
repair in one plan cannot change another plan's authority or milestone order.
Stewards can propose corrections and escalations. The
director decides sequencing and preserves the original acceptance and authority.

A missing component or a conflict with a locked clause becomes a proposal and a
named architectural gate. Clarifications requiring external authority become
foreground objective, goal or architecture questions. Ordinary technical uncertainty
uses the requesting activity, an authorized requested activity or an owning
supplier. A Director request selects an explicitly available read-only requested
activity, returns its complete reply and advances no assignment position. Corrections
within accepted work retain its milestone and acceptance.
The director cannot edit source, grant authority, accept its own plan or integrate
a candidate. An engineering task closes after verified staging integration. A standing goal
can be evaluated again in a later round. The workday and
production directives are deferred. One independent verdict covers the assembled goal.

Direction engages for initial planning, an explicit escalation and final
independent rejection. Evaluate missing information and invalidated assumptions
against the retained acceptance, routing decisions that need human authority.
Route reported public contract failures to the accountable owner. Ordinary
operation failures and same-owner activity repair stay within the assignment. The
host retains the canonical accepted plan and completed outcomes. At a revision
boundary the Director receives the previous plan, completed position, current
finding and relevant evidence references. Its response changes pending assignments; the
host preserves completed outcomes and original acceptance identities. The host alone
can adopt a human-approved architecture update at a recorded activity boundary;
Direction cannot change authority through a plan revision.
Malformed revision output returns to the same Director call with the exact
validation finding, without discarding the existing accepted plan.

## Missing-capability prerequisites

Only a missing capability required for the next architecture revision can
trigger Task Run within Architect. Use the approved Architect checkpoint
before Director creates the assignments for that capability. A capability-only
request retains the unmodified approved baseline as its checkpoint.
Resolve affected paths through Team and sequence assignments with explicit
dependencies, stable criteria and a sole accountable owner per assignment.
Supply each steward with the latest committed workspace and approved intent.
A steward assigned a contract change drafts or confirms its own batch and
receives a separate human approval through the parent execution. Dependent assignments wait for
the required approved files and their committed checkpoint. Implementation and
repair proceed under the approved intent and captured activity write boundary.

Retain earlier accepted assignments across revisions. Return the affected
proposal or verification finding to its accountable owner and resequence work
as required. Director and steward assignments share the parent issue and PR
identity. An assignment cannot confer a source write grant or change ownership.

### Work record baseline

For work admitted to delivery, supply the concise work title, original goal or
instruction, problem and intended outcome, scope, accountable components, and
accepted observable criteria with their planned checks to the Collaboration
work template. Preserve the original baseline as Direction revises a plan.
When an existing authorized workflow creates its work record before full
assignment admission, mark the outstanding fields pending and document the
accepted assignment on that same record when available. Keep observed results
separate from intent and planned verification.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| DI-1 | A goal requiring engineering work produces a Focus and an ordered plan of milestones, each with one owner and stable acceptance IDs. Director may name a captured contribution type for the owner. The host binds its complete sequence or the complete default when omitted. Unknown types and changes to a started assignment’s type are refused. A Director reply that selects, omits or reorders sequence activities is refused. |
| DI-2 | Planning writes no source change and starts no issue branch or task worktree. An explicit Director inbox request can run read-only research using its mapped component and resume planning with the report. A plan without a request runs no research activation. |
| DI-3 | A goal naming work for an owner that does not exist emits a `component` proposal milestone and a gate awaiting the architect, not a milestone assigned to a guessed owner. |
| DI-4 | A milestone whose work spans two owners is refused at validation with both owners named. |
| DI-5 | A request linking to existing accepted work reuses that milestone's owner and acceptance; a second implementation of the same contract is never planned. |
| DI-6 | Resolve prerequisites by stable identity, including forward references. Refuse duplicate, missing, circular and unsatisfied dependencies. Retain accepted supplier evidence and order needed deliveries before consumers. Service readiness and validation impacts create no execution edge. |
| DI-7 | A failed ordinary tool, check or self-review returns to the accountable activity or an earlier affected activity in the same milestone. No Director call or correction milestone is added. An explicit escalation or final independent rejection invokes Direction. |
| DI-8 | A goal that conflicts with a locked contract yields a change-request gate naming the contract id and clause, and no milestone touching that path is admitted. |
| DI-9 | Direction cannot write the registry or any locked contract file; the checked-edit refusal is observed, not merely asserted in the prompt. |
| DI-11 | Director input uses the selected activity context from Architecture, names referenced inputs, and makes complete definitions and relevant run evidence readable without application-imposed size caps. |
| DI-12 | Removing a prohibition paragraph that the host enforces leaves every scenario passing; removing an enforced check fails one. |
| DI-13 | A human clarification records its requesting actor and position. The original activity receives the complete recorded answer on continuation, including after restart without a duplicate prompt. |
| DI-14 | The plan render after `revise` differs from the previous render only in the fields the observation changed, so plan evolution is reviewable as a diff. |
| DI-15 | The same planner handles the initial sequence and a supplier request without a separate admission or retirement process. |
| DI-16 | Conflicting standalone or project-exclusive work is refused rather than queued. Goals in independent hosted receipts, including inventory Run and refinement, can be planned and revised concurrently without changing each other’s retained plan, position, issue or acceptance. |
| DI-17 | A verified staging goal closes after the configured checks and review are observed and the provider reports its merge identity. The host can integrate once gates are satisfied. |
| DI-19 | The first build refuses a component-scoped workday directive with a stated reason. |
| DI-20 | The director selects a supplier from a Team view. An unowned resource or ownership collision is reported with affected resources and owners instead of guessing a recipient. A supplier request grants no write authority. |
| DI-21 | A revision consumes the retained plan and complete relevant finding and proposes changes to pending work. The host rejects changes that remove completed outcomes, alter original acceptance or grant authority. A recorded human-approved model adoption can update subsequent activity capabilities in the same run. |
| DI-22 | Architect’s approved checkpoint precedes Director planning for a missing capability. Director creates distinct assignments using Team with stable owner criteria. Each dependent steward receives the latest committed predecessor files. Revision preserves unaffected assignments and evidence. |
| DI-23 | Direction can request a captured read-only requested activity. An attempt to dispatch a sequence activity as a request is refused. The result returns to the requesting position without completing assignment work. |
| DI-24 | Missing information or an invalidated assumption reaches Direction with evidence and the needed decision. A separate request to change a foreign public contract sequences the owning component and grants the requester no foreign write authority. |
| DI-25 | Direction supplies a readable issue baseline with the original instruction, scope, accountable owners and acceptance. An accepted plan revision links its changed intent and affected criteria on the same work record. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

DI-10, DI-18
