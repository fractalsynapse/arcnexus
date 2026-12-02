# Component-owned activity sequences

Status: proposed. The [exact amendment](component-activity-sequences.patch) `8afb6cc1` and
[digest manifest](component-activity-sequences.json) are ready for architect review.
The approved baseline and named editor must be recorded before applying the patch.
This is the scheduling decision for [issue #793](https://github.com/fractalsynapse/arcnexus/issues/793).

## Assignments and requests

Keep activity definitions under `activities`. Each component declares an
`activityFlow` with `sequence`, an ordered list of required assignment activity
IDs, and `requested`, a list of activities eligible for a separate, authorized
request. IDs reference that component's definitions. An ID belongs to at most one
list. Activities outside both lists require an explicit project actor binding,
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

Research is a separate inbox request. A requester needs an authorized reason and
access to the target's declared requested activity. Director-dispatched requests
are read-only. A caller waiting for requested work resumes at its original
position with the complete reply and evidence. A request cannot start a sequence
activity in isolation, advance the sequence, or satisfy an assignment gate.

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
   request membership. Migrate maintained component specs explicitly. Validate
   duplicate and unknown IDs, overlapping membership, references and executable
   bindings. Show the live metadata in Architect File using the existing ordered
   fields and YAML validation.
3. Replace Director step selection with assignment planning. Resolve and persist
   each complete sequence through the existing Workflow and Execution boundaries.
   Reuse one dispatcher per activity, one required-check gate, the existing inbox
   and the retained cursor. Preserve distinct host-only release and task-wide gate
   identities. Document the resulting artifact and update the corresponding
   changed role guidance.
4. Verify two owners with different declared orders, a Documentation no-change
   outcome, refusal of attempts to omit or reorder steps, read-only requested
   research, a required-check failure and rewind, a restart, and an Architect
   prerequisite assignment after its approved checkpoint. Check that the final
   Reviewer starts only after the assembled checks pass. Exercise one confined
   hosted run and inspect the resulting timeline before integration.
