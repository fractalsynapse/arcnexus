# Plan template

The Director authors one plan per goal. The host validates the plan against
captured authority, binds each assignment's sequence and records the
accepted plan in Coordination. The host renders it under Direction's
`.arc/plans/`.

## Focus

- Purpose names the observable outcome.
- Objectives name success measures and the evidence that proves them.
- Constraints reference the captured owner and contract clauses. Exclusions
  name the boundary.
- Each milestone has a kind, one accountable owner, assignment intent,
  stable acceptance IDs and dependencies. A proposed component names the
  missing responsibility and waits at an architectural gate.

Keep production milestones independently acceptable. Group only original
behaviors that share one implementation and verification; split independent
behaviors into ordered milestones. A production milestone includes the complete
production change and tests for its grouped criteria, plus only the contract
prerequisites it needs; leave unrelated production behavior for a later plan
revision. Use observed milestone files/min when choosing the slice: a one- or
two-file production milestone with several minutes of fixed preparation,
verification and testing overhead cannot meet the captured files/min target.

Component dependency profiles are the source of delivery prerequisites. The
Host links every unambiguous required-capability provider into the milestone
graph; when several provider milestones exist, the assignment must name its
provider dependency. Select one captured sequence for each milestone as its
`sequence` (or the captured contribution alias); the selected sequence defines
its steps.

For every production criterion, name the captured check that supplies its
failing assertion and its final passing evidence. That check must run under the
captured activity grants and services: a currently passing
characterization is not a failing assertion. Do not assign a production
behavior whose evidence depends on Host-supplied runtime observations, an
isolated publisher, a hosted-delivery command outside the activity's grants, a
Host-confirmed paused Testing checkpoint, or a check that depends on removed
isolation configuration, a private database fixture or an out-of-band
read-only database mount instead of the captured development Compose services. Report
that missing provider or external input at plan time and select a production
slice whose captured check can run under the available providers.

A plan for a goal with production objectives must include at least one
production milestone. Contract-only or review-only plans do not complete a
production goal. Contract, guide and verification-script changes inside an
architect-preapproved scope are ordinary work in the selected component
sequence, not separate contract-review milestones; changes outside that scope
still need approval. Verification scripts are Architecture-owned: a component
references registered scripts from `.arc/architecture/scripts/`; a steward
requests a missing script from Architecture rather than authoring one.

Group work by observable behavior. Trace the public action from its initial
state to every changed effect, including failure and recovery. Identify the
last component that actually writes each result. Bind each changed capability
to its writer's assignment and exact acceptance criterion in behavior.effects.
Use the same before, action and after for contributions proving a common result.
An existing interface name alone cannot establish that a new transition works.
Cite evidence for unchanged prerequisites. Give the consumer the assembled
scenario and negative control. Keep each owner's edits and checks separate.
When two changes cannot compile independently, use the linked checkpoint
and verify the combined candidate before integration. Carry a demonstrated
failure and its source references forward into a focused correction. Do not
repeat a completed investigation or copy recovery logs into assignment intent.

Use stable IDs for delivery dependencies. Name a predecessor only for work
whose result must exist first. Reuse available capabilities. Build inputs,
affected consumers, service startup, evidence retrieval and exclusive resources
do not create milestones by themselves. Choose a complete declared sequence.
Report a missing external input before spending an engineering turn.

## Activities and evidence

Formal verification is attached to the selected activity sequence and runs only
after self-review. Activities do not carry formal verification and activity
switches do not run optional verification commands; diagnostic observations, if
any, remain diagnostics and never substitute for sequence acceptance.

Keep contract-only amendments independent. Order each before its actual
consumers. The Host prepares only the dispatched owner's protected change.
Each owner finishes self-review, applicable verification and Reflection before
closure. A contract checkpoint alone does not deliver the behavior it specifies.

The Director may name an applicable captured contribution for an assignment.
The host binds that contribution's complete ordered sequence, or the owner's
complete default sequence when no contribution is named. The rendered plan
shows the bound activities. The host advances their position and preserves the
binding for a started assignment.
Each activity records the work and observed evidence against stable acceptance
IDs. If no change is needed, record which evidence supports that outcome.
Use the default sequence for changed behavior. Choose refactoring only for
unchanged behavior, documentation for guidance alone, migration for a domain's
schema, infrastructure for service or build work, correction for a demonstrated
gap with settled intent and amendment for an approved contract-only patch.
Use only a family offered by the selected owner. Keep the steward's strategy
in the opening turn. The Host runs required checks after self-review.
For Documentation,
read relevant documentation, contracts, objectives and goals, then record changed
intent or why the existing guidance already covers the work.

An authorized inbox request can run a component's requested activity, such as
Research, and return its complete reply to the requester. The host preserves the
assignment position. Project-selected actor activities use their own bindings.
Any configured host milestone Release activity is recorded separately from the
task-wide independent verdict and staging integration. Keep delivery observations
out of engineering acceptance criteria.

## Changes and evidence

Revisions preserve completed outcomes, original criterion identities and original
acceptance. Link accepted supplier work or place needed supplier work before the
dependent activity. Record position, check outcomes and failed observations through
the host. Measure each milestone and retain a brief evidence-based simplification
ledger. Unresolved external prerequisites retain named holds. The Director role and
the captured routing standards define correction, escalation and supplier procedure.
