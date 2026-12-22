# ArcNexus project contract

Stage: **locked**. See the [registry](registry.yaml) for authority and history.

## Obligations

A project is one Git repository, one knowledge root, one component and check catalog,
and one authoritative store. Resolve the project from a working directory and verify the
canonical Git remote. Standalone development uses one sequential lane. Hosted independent
task invocations may execute concurrently in isolated lanes with one owner per logical
task. Plan, Architect, inventory Run and refinement hold the project-exclusive lane.
Staging integration always serializes per repository. The project definition supplies its identity,
bindings, shared references and delivery policy. Credentials remain outside source.
The component types are project, app and plugin. Each declares its purpose,
measurable objectives and constraints, owned roots, and its activity map. An app
owns its composition, operator entry point and app-local tests. A plugin owns
its public entry and implements a reusable service or capability.

Every public application or service interface is implemented through a Cordis plugin.
The CLI app owns its transport contract in `apps/cli/` and composes trusted
plugins, including the shared Commands SDK. Each plugin has one owner
and keeps its public entry, interface, source, documentation, tests and owner-specific
scripts together in `packages/<plugin>/`. Root documentation and scripts serve the
whole project. A package exposes only its public entry. Private helpers remain local.

The architecture catalog is the only authored ownership map. Exactly one owner covers
each tracked maintained path. A steward has full project read access and writes only
owned paths through checked edits. The project owns cross-cutting governance. Its
authored rules and commands are reused by reference. Use the least code that meets the
accepted contract. Add a service seam for an actual consumer or a responsibility that
must be independently replaceable.

Plan uses the exclusive project lane. Admission resolves the approved catalog,
write authority, checks, revision, bindings identity and trusted plugin
composition. A project that needs setup exposes the missing prerequisite
before Plan starts. The same Plan flow is available once it is resolved.
The project definition may select repository-relative documentation directories
for default Planner discovery. These paths guide source selection within the
captured revision. An omitted or empty list permits repository-wide discovery.
Reload that integrated model after every
architecture update authorized under the project policy at a recorded activity boundary, once
required implementation and handlers are validated. Revalidate retained work before
the next activation in the same run, preserving original acceptance and historical
evidence. An in-flight activation keeps its recorded model identity. Commit and
upstream authority belong to the host. Candidate source cannot authorize executable
host plugins or composition changes; adopting an updated runtime requires the
trusted host's recorded validation under the approved architectural authority.
`.arc/plans/` and `.arc/learning/` are generated records. They cannot grant authority.
Authored goals under the project knowledge root persist across rounds. Each goal
declares priority, requirements and observable measures. A round evaluates the
pinned inventory serially; an observation can establish that a measure already
holds on current staging. Keep one configuration version. Main integration, tags and release remain human-controlled.

## Local exploration and remote staging

For this project these rules govern the human decision in every architecture
and delivery interface, including ARC-28, ARC-29, DI-21, WFL-6, WFL-14 and EX-33.
They supersede per-batch human approval within the scope below. Keep all other
validation, sequencing, independent review and evidence requirements.

Local work under an authorized objective may explore contract, guidance,
registry and implementation changes without asking for permission at each
step. A named bootstrap editor may prepare and test changes on a local issue
branch. Within ArcNexus the trusted Host alone applies protected batches.
It must verify isolation from trusted configuration and actual destinations
before admission and application. Only disposable local stores, workspaces
and local test remotes with no shared publication authority qualify for
automatic adoption. A branch name, agent input or candidate setting cannot
establish isolation. Unknown or changed scope blocks automatic application.

Keep each exact proposal, owner evidence, preimages, derived registry history,
validation result and reversible checkpoint. Record local application distinctly
from human consent. Preserve the original owner boundaries, required checks,
acceptance, runtime trust and available privileges. Revalidate at activity
boundaries. A conflicting or stale change returns for repair. Local decisions
cannot unlock a shared write, survive a change of scope as authority or
retroactively clear a pending gate. Explicit decisions on new objectives,
quantitative limits, privileged access and production remain separate.

Before integrating a ready PR into remote staging, show the architect the PR,
aggregate diff, protected changes and verification status. Ask whether they
want to review it. Silence holds delivery. A request to review waits for
explicit acceptance. Declining personal review permits normal integration
subject to existing merge authority, independent acceptance, required reviews,
CI and guarded publication. Record the actual choice and any review outcome.
Rejection returns the candidate for correction. Never infer consent from
a local result or write a fictitious human approval into the registry.

Bind the choice to repository, PR, target and reviewed changes including
paths, modes and before/after content. Reuse it across restarts and retries
with identical changes. Execution metadata outside the diff cannot invalidate
it. Changed contents require a fresh choice. Recheck head, base, applicable
evidence and merge result independently. Direct pushes cannot bypass the PR.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| PRJ-1 | Resolve from a nested directory returns the project and the deepest applicable component; an unrelated directory returns an input error naming what was missing. |
| PRJ-2 | Two equally applicable components for one path is an input error, not a tie-break. |
| PRJ-3 | A tracked maintained path with zero owners or two owners fails validation, naming the path. |
| PRJ-4 | Unapproved architecture, guidance or plugin edits cannot change authority. An exact update authorized under the project policy, validated implementation and recorded host adoption can update the next activity in the same run. Historical observations retain their original model identity and original acceptance is preserved. |
| PRJ-5 | A dirty working tree or a HEAD that differs from the captured base is refused before any store row is written. |
| PRJ-6 | A second staging publication grant is a finding naming its owner and source. |
| PRJ-7 | A missing executable binding fails with the binding name; setting `PATH` does not satisfy it. |
| PRJ-8 | A configuration file at a non-current version produces a finding, and no reader attempts to interpret it. |
| PRJ-9 | A plan or learning file that grants a permission, widens a scope or weakens a check is rejected as authority. |
| PRJ-10 | Two projects on one machine get separate stores and lanes; neither observes the other's state. |
| PRJ-11 | Identity is verified from the remote URL: a renamed local clone still resolves to the same project. |
| PRJ-12 | A run that dies retains its branch, checkpoints and evidence. A new attempt reconciles the interrupted workspace and remote effects, removes the old task-owned worktree after preservation, and resumes at the first unfinished activity. |
| PRJ-13 | Moving an owner-local contract, test or script outside its owner root fails ownership validation. The CLI can substitute a trusted plugin at composition without changing a consuming plugin. |
| PRJ-14 | A target repository plugin declaration cannot execute privileged host code or replace the application composition. |
| PRJ-15 | The CLI app owns `apps/cli`, the Commands plugin owns `packages/commands`, and the project owner owns neither path. Both the app and plugin expose their own complete component specifications. |
| PRJ-16 | A repository awaiting catalog or write setup reports the missing prerequisite. Once set up, its verified repository identity enters the same Plan flow as an existing project. Documentation directories are captured with project settings and grant no authority. |
| PRJ-17 | Independent hosted tasks for one repository can use separate lanes and immutable admitted bases. Project-exclusive work refuses a conflicting admission. Per-task authority, staging verification and production authority remain in force. |
| PRJ-18 | Two valid local steward batches proceed without human prompts. A forged local destination, stale preimage, owner mismatch or attempt to weaken required verification blocks application. Local decisions confer no shared authority. |
| PRJ-19 | A ready remote staging PR holds for a review choice. Choosing review holds until acceptance. Skipping personal review preserves required checks and reviews. Restart reuses the choice for the same diff and target. Changing either invalidates it. |
