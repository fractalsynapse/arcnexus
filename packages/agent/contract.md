# Agent plugin contract

Stage: **proposed**. The [registry](../../docs/interface/registry.yaml) records its status.

## Agent

Agent is the central runtime interface for one actor in an ArcNexus task. The
director, every component steward and the independent reviewer use the same Agent
interface. Each receives its own identity and resolved scope. Their differences
come from the goal, role, activity, evidence access and allowed operations.

The Agent view gives consumers the actor's purpose, goal and acceptance references,
questions, constraints, instructions and applicable standards. It identifies what
the actor can observe and do. Observations come through scoped capabilities such as
reading project sources, reading captured evidence, or receiving a recorded answer.
Operations name the host actions available to this actor and activity, including
checked edits where authorized. An observation or operation result carries evidence
identity where applicable. Resolve this view from the captured project and plugin
definitions and the current task position. Keep each rule at its authored source.

## Activities

An Agent activates for one named activity. The host resolves an assignment
activation from the recorded position in the component sequence. A separate
requested activation resolves through the authorized inbox; project actor
activations use explicit project bindings. The acting component supplies its
complete activity mapping from the captured
[catalog](../../.arc/architecture/project.yaml). Resolve the activity's role,
execution profile, instructions, applicable standards and declared operations
against the actor's captured authority. Actor identity distinguishes director,
steward and reviewer. The activity determines what that actor is doing and which
capabilities it receives for that work.

Both inspection and activation expose the resolved activity. The host enforces
its capabilities. A request from an Agent cannot switch its own activity or carry
a capability from an earlier activity into a later one. Workflow advances the
recorded activity position. Direction orders assignments. A declared
`release` activity uses the catalog's host executor.

At the start of the shared inspection and activation context, explain how to
choose among local work, a requested activity, escalation and delegation.
Display the actually available requested activity IDs, their purposes and
their mapped invocations. Give stewards a decision-focused Research example:
consult related retained reports, name the question and the action its answer
could change, invoke the mapped operation and wait for the complete report.
Expose no tool or grant absent from the captured requester scope.

Escalate when necessary information is unavailable or evidence invalidates an
assumption driving the accepted strategy. State the missing input or premise,
its supporting evidence, affected acceptance and needed decision. Delegate
through a supplier request when a required change belongs to another
component's public contract. State the contract, observable change, affected
criterion and evidence. The owning steward manages internal design and
implementation. Report observed failures against an unchanged public contract
for owner routing. Handle ordinary same-owner corrections within the current
assignment.

## Public interface

| Operation | Contract |
| --- | --- |
| `inspect(input)` | Describe the resolved Agent and render the request it would pass to Codex. Name unavailable runtime inputs as placeholders. Inspection reads without model calls, writes, worktrees or upstream effects. |
| `activate(input, signal)` | Run one scoped activation using the same resolved Agent and request builder. Surface progress and observations. Return a typed result or an explicit supplier request, escalation, unavailable, failed or cancelled outcome, with evidence references. Observe cancellation through Execution. |

Input identifies the captured project, actor, owner where applicable, activity
and available task position. Each activation uses the latest host-adopted approved
model at its start, with full acting purpose, selected activity instructions and
resolved operation/verification bindings. It can read authorized complete run
observations and measured profile usage through mapped operations. The run may
adopt approved architecture between activations; the actor cannot approve or
perform that transition itself. Activation requires an admitted task and resolved
inputs. Inspection can run before task admission. An activation carries the actor’s identity,
its captured authority and its goal throughout the call. Both use the single request
builder owned by [Architecture](../architecture/contract.md).

The [Commands SDK](../commands/contract.md) uses Agent inspection for `inspect`.
The task lane handles Director and final Reviewer as special actor types through
the same Agent interface used by stewards:

1. The Director runs first under `direction/planning` and returns the initial plan.
   [Direction](../direction/contract.md) owns assignment order and later plan revisions.
2. Steward Agents execute the milestones in order. Resolve a required foreign
   contract change through [Team](../team/contract.md) and return the supplier
   request to Direction.
3. After the assembled checks, [Verification](../verification/contract.md)
   invokes the final read-only [Reviewer](../reviewer/contract.md) under
   `reviewer/assessment`. The Reviewer can return evidence-linked lessons in the
   same activation. An accepting verdict allows staging delivery for that candidate. A rejected
   verdict returns criteria and evidence to Direction for a correction milestone.
   Review the corrected candidate through the same gate.

Agent delegates harness execution and enforcement to [Execution](../execution/contract.md).
It resolves a scope from the authority captured for that actor and activity. A tool
argument, a role description or another agent's request cannot widen that scope.
The director and reviewer have read-only access to their captured inputs and cannot
edit source. The steward's operations follow the current owner and activity. The
reviewer receives the complete authorized evidence by reference.

[Coordination](../coordination/contract.md) persists state and evidence. Direction
owns assignment order, Verification owns acceptance, and [Delivery](../delivery/contract.md)
owns staging integration. An Agent is scoped to an actor and task. It carries no
separate durable memory, peer scheduler or publication capability.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| AGT-1 | Inspecting the director, a steward and the reviewer uses one public Agent interface and shows each actor's goal, current activity, resolved role and profile, instructions, standards, observations and allowed operations. |
| AGT-2 | For the same capture, actor and activity, the inspected context matches the request received by the Codex adapter, apart from named runtime-only placeholders. Inspection calls no model and creates no state. |
| AGT-3 | A director or reviewer write, another owner's edit, and an operation outside the current activity are refused by the host even when requested through Agent. |
| AGT-4 | In a two-owner task, the first Agent returns a supplier request. Direction sequences the supplier and both run through the same Agent interface, one activation at a time. |
| AGT-5 | The independent reviewer receives the captured acceptance and complete authorized evidence by reference. The result cites criteria and evidence and gives the reviewer no authoring or delivery authority. |
| AGT-6 | Cancelling an activation stops managed work through Execution and retains the outcome and observations under the task's evidence identity. |
| AGT-7 | For the Agent component steward, inspection and activation in `testing` expose the captured `owner-tests` operation. In `documentation`, where that operation is absent, the host refuses it even if the Agent could call it in the earlier activity. |
| AGT-8 | An Agent attempt to activate the host-only `release` activity is refused. The task lane records integration from the host's delivery result. |
| AGT-9 | A task starts with the Director, runs its stewards in order and reaches the final Reviewer through the same Agent interface. A rejection returns evidence to Direction for a correction and blocks delivery of the rejected candidate. The corrected candidate uses the same independent review gate. |
| AGT-10 | After approved in-run model adoption, the next actor inspection/activation uses matching updated instructions and operation parameters. Prior activations keep their original identity and all actors can read their authorized complete run timeline without acquiring write authority. |
| AGT-11 | Inspection and activation show the same early guidance on available requested activities, escalation and contract delegation. A component without a mapped request cannot acquire one from prompt text. |
