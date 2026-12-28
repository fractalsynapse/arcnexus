# ArcNexus

Read the [charter](docs/charter.md), [development direction](docs/dev.md), and the
applicable [locked contracts](docs/interface/README.md). The aim is real
architecture-directed self-development through the host CLI.

## Authority and ownership

The architect owns project intent, boundaries and contract changes. Follow the
[project decision policy](docs/interface/arcnexus-project.md#local-exploration-and-remote-staging)
for local exploration and automatic guarded staging after council approval. Outside its scope,
check the request against the applicable locked clauses. If they conflict, name
the clause and consequence, propose a resolution, and wait for the architect.
Approval can authorize a named editor or the trusted host to apply the exact
reviewed change on an issue branch. Agent checked-edit tools refuse locks and
their registry. Host application requires a matching baseline and recorded authority under that policy. After validating required implementation and available handlers, the
trusted host can adopt the approved resolved architecture between activities in
the same run. Revalidate pending work and affected evidence together; preserve
original acceptance and the authority identity of historical activations.

The [catalog](.arc/architecture/project.yaml) names the sole owner for every path.
Change only the accountable owner's scope. Use another plugin through its public
entry and request its contribution through the director when necessary. Candidate
edits cannot authorize changes to the task's authority, checks or acceptance.
Only recorded approved architecture adoption updates subsequent instructions,
ownership, operations and verification together. Generic product code consumes the target project's guidance as data
and keeps ArcNexus-specific release rules in this repository.

## Working style

- Make every public interface a Cordis plugin. Co-locate its contract, public entry,
  implementation, docs, tests and owner-specific scripts. Compose the CLI in
  [apps/cli](apps/cli/README.md).
- Code duplication and boilerplate are prohibited everywhere in this repository.
  Use the least code that satisfies the accepted outcome. Define each responsibility,
  behavior, schema, component, style and command once, and reuse its canonical
  implementation directly. When you find duplication or boilerplate, fix it as
  part of the current work through the existing ownership and approval boundaries.
  Apply the same rule to production code, prototypes, tests, tooling and guidance.
- NEVER EVER create or introduce a quantitative limit without the human architect's
  express permission. Every implemented limit must have an entry in the
  [accepted-limits log](.arc/architecture/accepted-limits.md) citing that approval.
  If approval is absent from the log, the limit MUST NOT be implemented. This also
  applies to defaults, temporary safeguards, retry ceilings, timeouts, content and
  collection caps, and truncation. Let the harness govern its capacity. Agents may
  record the human's actual approval; they cannot approve limits or infer permission.
- Author all maintained code in strict TypeScript, including tests, fixtures and
  build and CI tooling. Follow the class and helper rules in the
  [TypeScript standard](docs/foundation/typescript-standard.md).
  Add a seam for a real consumer or independently replaceable responsibility.
- For behavioral changes, record intent first and observe a failing public regression
  before implementing. For refactors, preserve the behavioral evidence. Use only
  the checks relevant to the current contribution, then verify assembled delivery
  against captured acceptance.

## Agent and Team

Agent is the central conceptual model of ArcNexus. Use one scoped Agent interface
for the director, component stewards and independent reviewer. Applications and
plugins inspect, activate or manage those agents through their public boundary.
Read the [Agent contract proposal](packages/agent/contract.md) for the shared view
of purpose, instructions, observations, standards and allowed operations. Resolve
the current activity from the captured catalog and plan position. Activities select
the Agent's role, profile and capabilities for the work at hand. Author each
activity in its component specification. Missing activities are unavailable.

Team gives Direction an ordered roster of eligible stewards and resolves resource
ownership from the captured catalog. Direction sequences requests and work.
Use the [Team proposal](packages/team/contract.md) for those boundaries.
The Director starts the Agent loop and the final Reviewer assesses the assembled
candidate through Verification. Route rejected criteria and evidence back to
Direction for correction. [Reviewer](packages/reviewer/contract.md) owns
`.arc/learning/` and returns evidence-linked lessons.
The CLI app owns terminal behavior and delegates through the
[shared Commands SDK](packages/commands/contract.md).

## Direction and evidence

The director generates the sequence from the [plan template](.arc/architecture/plan-template.md).
Each milestone has one accountable owner and stable acceptance criteria. Ordinary
tool, check and self-review failures return to the caller or earliest affected
activity within that milestone. Persist the rewind and preserve completed edit
receipts, complete answers and unaffected evidence. Direction engages initially,
on explicit escalation and after final independent rejection. Link
already accepted supplier work, or place required supplier work before the dependent
milestone. Escalate a decision that needs different authority. Human approval concerns
objectives and architecture. Goal changes use independent review and verified
staging delivery. Routine repairs and plan sequencing add no approval gates. External prerequisites remain named holds.
The host validates
authority and persists plan and learning records. Stream and retain complete
exposed harness and host observations through the existing journal/evidence path.
Continuously measure time, reported tokens and attributable cost overall and per
execution profile; use those findings in later assessments. Keep bulk logs and
transcripts outside source and preserve failed observations.

Follow the [qualification plan](docs/plans/self-development-mvp.md) for executable
changes and the self-development gate. Deterministic tests, actual host confinement,
CI and live inference are distinct evidence. Report gaps. Use existing evidence
when candidate, criteria and environment still match. During bootstrap, use the
repository delivery workflow for a named missing capability, then demonstrate
that capability through the platform and use it for subsequent work.

Refinement runs Plan, Architect and all approved priority-ordered goals. Each round
reassesses the guides and implementation using prior results. Goals contain
outcomes and success measures without component owners or execution results.
Keep exact architecture diffs and record their authority under the project decision policy. Deliver prerequisites
inside Architect through the normal task workflow before Run captures the new
accepted model. Approval pauses and interruptions retain the same round cursor.
Qualify with three consecutive live rounds showing useful guide and implementation
refinement and subsequent use of prior evidence. Justified no change is valid;
operator repair, bypassed checks and uncontrolled aborts break the streak. Changes
to the execution path restart qualification. Main and releases remain separate.

## Experiment rules

1. Do not waste time running an experiment that we know has already failed.
2. Only continue experiments where we have experienced expected or better than
   expected results so far.

## Repository delivery

Use [release workflow](.agents/skills/release-workflow/SKILL.md) and the
[ArcNexus release procedure](.agents/skills/arcnexus-release/SKILL.md). Adopt or
create an issue, verify canonical HTTPS origin and current `origin/staging`, and
use the issue-numbered work branch. Keep commits and the staging PR issue-linked.
Record a changelog entry for visible changes. Use
[ArcNexus guidance](.agents/skills/arcnexus-guidance/SKILL.md) for guidance changes and
[verification](.agents/skills/arcnexus-verification/SKILL.md) before claiming readiness.
Ask whether the architect wants to review the ready remote staging PR under the project decision policy.
Agents integrate only after verified acceptance, green required CI and required
review. The architect controls production actions.

Before starting replacement work, switching away from an unfinished delivery,
or cleaning up, inspect the issue, PR, branch commits, and every associated
worktree for unique changes. Reuse the existing issue and branch for the same
work. Commit and push intended changes on that issue-linked branch and record
the exact commit and next step before handing off. Never use stash. When a delivery
supersedes another branch, compare its changes with staging, including squashed
changes, and reconcile anything missing before closing it.

After the staging merge and its required checks pass, verify the delivered
changes, retire the delivery branch locally and on the remote, and remove its
old worktrees. Preserve unfinished work on an active issue-linked branch or,
when explicitly deferred, in a verified recovery archive with its issue,
acceptance criteria, and commit or worktree snapshot recorded. Delete a branch
or worktree only after verifying that all its unique work is delivered or
recoverable. Leave the primary checkout clean on staging and keep main and
staging aligned with their corresponding remote branches.

## CodeGraph

If `.codegraph/` exists, use CodeGraph to locate or understand code before searching
source. Leave indexing to the user. Otherwise use `rg`.
