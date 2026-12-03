# ArcNexus project contract

Stage: **locked**. See the [registry](registry.yaml) for authority and history.

## Obligations

A project is one Git repository, one knowledge root, one component and check catalog,
and one authoritative store. Resolve the project from a working directory and verify the
canonical Git remote. Standalone development uses one sequential lane. Independent hosted
Plan, Architect, explicit Run, inventory Run and refinement invocations may execute
concurrently in isolated lanes. Each retains its own receipt, immutable admitted input
identities, workspace, evidence and fenced writer, with one activation at a time per
execution. Children within each invocation remain sequential. Staging integration always
serializes per repository. The project definition supplies its identity,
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

Standalone Plan uses the exclusive project lane; hosted Plan uses its isolated
invocation lane. Admission resolves the approved catalog,
write authority, checks, revision, bindings identity and trusted plugin
composition. A project that needs setup exposes the missing prerequisite
before Plan starts. The same Plan flow is available once it is resolved.
The project definition may select repository-relative documentation directories
for default Planner discovery. These paths guide source selection within the
captured revision. An omitted or empty list permits repository-wide discovery.
Reload that integrated model after every
applied human-approved architecture update at a recorded activity boundary, once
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

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| PRJ-1 | Resolve from a nested directory returns the project and the deepest applicable component; an unrelated directory returns an input error naming what was missing. |
| PRJ-2 | Two equally applicable components for one path is an input error, not a tie-break. |
| PRJ-3 | A tracked maintained path with zero owners or two owners fails validation, naming the path. |
| PRJ-4 | Unapproved architecture, guidance or plugin edits cannot change authority. An exact human-approved update, validated implementation and recorded host adoption can update the next activity in the same run. Historical observations retain their original model identity and original acceptance is preserved. |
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
| PRJ-17 | Independent hosted Plan, Architect, explicit Run, inventory Run and refinement invocations for one repository can overlap with distinct receipts, immutable admitted input identities, workspaces, evidence and fenced writers. Each execution permits one activation at a time and retains sequential children. Standalone SQLite work remains sequential. Per-execution authority, staging verification and production authority remain in force. |
