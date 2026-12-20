# Component-owned activity sequences

Status: approved. Adrian Webb approved the [exact amendment](component-activity-sequences.patch)
`4d899346` and delegated application to Codex in this chat on 2026-12-02. The
approved bytes and staging baseline match the [digest manifest](component-activity-sequences.json).
Codex applied the exact amendment in `aff1ebce`.
This is the scheduling decision for [issue #793](https://github.com/fractalsynapse/arcnexus/issues/793).

## Assignments and requests

Keep activity definitions under `activities`. Each component declares an
`activityFlow` with `sequence`, an ordered list of required assignment activity
IDs, and `requested`, a list of activities eligible for a separate, authorized
request. Components choose their own IDs, sequence and requested activities.
IDs reference that component's definitions. An ID belongs to at most one list.
Activities outside both lists require an explicit project actor binding,
such as Director planning, Planner alignment, Architect updating, or independent
assessment. An empty sequence means the component cannot receive engineering
assignments. The live Architect File editor and Host use the same validation.

ArcNexus components with ordinary engineering duties migrate to Documentation,
Testing, Implementation and Self-review in that order. Declare a host milestone
Release activity in the sequence when its integration behavior is configured.
The task-wide independent review and staging delivery still follow the completed
milestones. This resolves the earlier design's ambiguous use of Release for both a
milestone step and final publication. The flow comes from the accepted component
definition and can differ by component after architecture approval.

Direction owns milestone order, assignments, accountable owners, acceptance and
dependencies. Each new assignment runs its owner's whole sequence. The Director's
response schema has no activity list or applicability flags. The host binds the
sequence and records it in the accepted plan. Documentation starts by checking
the assignment against relevant guides, objectives, goals and contracts. If those
sources already cover the work, the steward records what it inspected and the
reason no change is needed. This is an activity outcome and still goes through the
required verification gate. The same rule applies to other sequence activities.

## Instruction documents

Store each component activity's `instructions` as one Markdown string. Use a YAML
literal block for multiline instructions so paragraphs, examples, lists and code
fences render as authored. Migrate all maintained component definitions, examples
and live fixtures. Preserve the content and order of existing entries when turning
lists into documents. The shared Architecture schema, Host request builder and
Architect File editor use the same string. Historical captures and receipts keep
their original bytes and remain readable through the recorded-revision path.
This resolves the migration choice in the earlier [Markdown instruction proposal](../../../../docs/plans/mockup/architecture-proposals/component-instructions-markdown.md).

## Ad hoc work, escalation and delegation

- **Use a requested activity to gather evidence.** Put the available activities,
  their purpose, when to use them and the exact mapped invocation in the first
  part of every eligible steward's context. Resolve this once from the captured
  component, requester scope and mapped tools, and use it for both inspection and
  activation. For Research, check relevant retained reports before asking a
  focused question. Include the pending decision and what would change it. The
  inbox returns the full report with sources, evidence and remaining uncertainty
  to the original activity position. For example, ask Research to verify driver
  behavior on an upstream version when the answer affects a contract test. Custom
  requested activities can use the same typed report path and scoped dispatcher.
  A request cannot start a sequence activity, advance the sequence, or satisfy an
  assignment gate. Director-dispatched requests are read-only.
- **Escalate a missing decision or invalidated assumption.** If available sources
  and permitted research cannot supply information the steward needs, or new
  evidence invalidates a premise of the accepted strategy, raise it through the
  existing escalation path. State the missing input or premise, what established
  the problem, the affected acceptance criterion and the decision needed. Direction
  routes any decision requiring human authority to the human. Routine same-owner
  fixes stay within the assignment.
- **Delegate a needed public contract change.** Identify the owning component
  through Team. Send the contract reference, required observable change,
  affected criterion and evidence through the existing supplier request. Direction
  links qualifying existing work or sequences the owner's complete assignment
  before its dependent. The owner decides how to implement the contract within
  its scope and follows the existing approval requirements. For example, request
  a stable retry result from the Commands contract without prescribing the
  Workflow cursor storage. If another component's behavior violates its existing
  contract, report the observed behavior for owner routing. Component internals
  stay with the owning steward.

## Recovery and adoption

- A newly admitted goal, explicit task, supplier assignment, Architect
  implementation assignment, or distinct corrective assignment starts at the
  first position in its component's sequence.
- An ordinary failure within an accepted assignment rewinds to the earliest
  affected position in that sequence. Required verification must pass before
  progression. Unaffected evidence and completed answers can be reused. A
  resumed assignment continues at the recorded position.
- Revisions can order pending assignments and refine their instructions within
  accepted authority. A model reply cannot rewrite a captured activity sequence.
  Approved adoption validates pending sequence changes against the completed
  prefix and required evidence before continuing. Incompatible changes hold at
  the adoption boundary and retain the original evidence.
- Drain or retain already admitted receipts on their recorded workflow during
  rollout. Keep historical plan and journal identities readable. New admissions
  use explicit catalog declarations after validation. A historical disposition
  cannot authorize a new assignment to omit a required activity.

## Implementation and verification

1. Reproduce the current gap through the public workflow with a focused test where
   the Director marks Documentation inapplicable. Add a distinct Research
   request case. Establish expected outcomes against the approved amendment.
2. Use Architecture's existing Cordis model and shared validator for sequence and
   request membership and one Markdown instruction document. Migrate maintained
   component specs and fixtures explicitly. Validate duplicate and unknown IDs,
   overlapping membership, references, executable bindings and instruction type.
   Show the live metadata in Architect File using the existing ordered fields,
   Markdown editor and YAML validation.
3. Replace Director step selection with assignment planning. Resolve and persist
   each complete sequence through the existing Workflow and Execution boundaries.
   Reuse one dispatcher per activity, one required-check gate, the existing inbox
   and the retained cursor. Preserve distinct host-only release and task-wide gate
   identities. Build a shared early context section for ad hoc work, escalation
   and delegation. Update the corresponding role guidance to point to that
   section and remove conflicting directions.
4. Verify two owners with different declared orders, a Documentation no-change
   outcome, refusal of attempts to omit or reorder steps, read-only requested
   research and a requested activity with a custom ID, an evidence-backed
   escalation, contract delegation with withheld foreign write authority, a
   required-check failure and rewind, a restart, and an Architect prerequisite
   assignment after its approved checkpoint. Validate Markdown on Form and Raw
   round trips, in inspect and in the actual activation. Check that the final
   Reviewer starts only after the assembled checks pass. Exercise one confined
   hosted run that needs research and verify its report reaches the original
   activity before that activity continues.
