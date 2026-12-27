# Accepted quantitative limits

This is the approval log required by [AGENTS.md](../../AGENTS.md). A quantitative
limit may be implemented only when an entry here records the human architect's
express approval. Agents cannot authorize limits. Each entry must identify the
scope, exact approved value or rule, and the actual approval evidence. Changing a
value or extending its scope requires express human approval recorded here first.
Code, an agent's recommendation, and an existing unapproved limit are not approval.

Recorded on 2026-11-19 from explicit human instructions in this conversation:

| ID                | Scope                                                                         | Approved limit                                                                                                                                                | Human approval evidence                                                                                                                                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CODE-FILE         | Maintained code after formatting                                              | 500 physical lines per file, including comments and blank lines                                                                                               | Human-provided AGENTS.md instructions: “maintained code files must fit within 500 physical lines”. See [TypeScript standard](../../docs/foundation/typescript-standard.md).                                                                  |
| CODE-FUNCTION     | Functions, methods, constructors and callbacks after formatting               | 30 physical lines, including comments and blank lines                                                                                                         | Same explicit instruction: “functions, methods, constructors, and callbacks within 30, including comments and blank lines.”                                                                                                                  |
| PROJECT-WRITER    | Standalone development, project-exclusive workflows and each hosted execution | One standalone or exclusive project writer, one active writer and activation per admitted execution, and one fenced staging integration writer per repository | Human restart direction and exact approval of the parallel task execution amendment. See [Execution](../../packages/execution/contract.md) and [Coordination](../../packages/coordination/contract.md).                                      |
| CHECKED-FILE      | An acknowledged model checked edit                                            | Exactly one maintained file per edit                                                                                                                          | Human instruction: “require the steward to write one file at a time”. See [Execution](../../packages/execution/contract.md).                                                                                                                 |
| MILESTONE-OWNER   | An accepted milestone                                                         | Exactly one accountable component owner                                                                                                                       | Human-provided AGENTS.md instructions: “Each milestone has exactly one accountable owner”. See [plan template](plan-template.md).                                                                                                            |
| REFINEMENT-ROUNDS | Requested refinement invocation                                               | Positive integer round count supplied by the caller; default one round                                                                                        | Human-approved implementation plan: “Default to one round; require a positive integer.” This authorizes the requested count, not a separate automatic maximum.                                                                               |
| QUALIFICATION     | Completion of the self-healing refinement plan                                | Three consecutive successful live refinement rounds                                                                                                           | Human implementation request: “The plan is complete only when that live evidence demonstrates three successful continuous rounds.” This is acceptance, not a runtime retry or work budget.                                                   |
| DEBUG-REASSESS    | Engineering diagnosis                                                         | After three functionally identical attempts without progress, diagnose and change approach or report the blocker                                              | Human-provided AGENTS.md instruction: “After three functionally identical attempts without progress, diagnose and change approach or report the blocker.” This requires reassessment; it does not authorize an automatic task retry ceiling. |

Recorded on 2026-11-25 from explicit human instructions in this conversation:

| ID               | Scope                                                | Approved limit                                                                     | Human approval evidence                                                                                                                              |
| ---------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| WEB-DIFF-CONTEXT | Context displayed in generated browser unified diffs | Up to three unchanged lines on each side of a change, combined when ranges overlap | Human request: “show the changes with 3 lines of context on each side with line numbers (basically the unified diff)”. Applies to presentation only. |

Recorded on 2026-11-29 from explicit human instructions in this conversation:

| ID                 | Scope                                                     | Approved limit                                                                                                                         | Human approval evidence                                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WEB-COMMAND-HEIGHT | Browser command panel and its expanding instruction field | The entire panel occupies at most three quarters of the viewport height. Instruction text remains editable when it exceeds that space. | Human instruction on PR #772: “the command panel instruction input can not expand above three quarters of the screen so it never breaks out of the screen containment and so a little bit of the underlying page and the header links still show up.” |

Recorded on 2026-11-30 from explicit human approval in this conversation:

| ID               | Scope                                                                                 | Approved limit                                | Human approval evidence                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HOST-CONCURRENCY | Rolling worker pool for one registered capacity provider across its assigned projects | Configurable positive worker count, default 3 | Human request: “a configurable concurrency that defaults to 3” and approval to implement the single-login workers and autonomous staging delivery plan. Issue [#774](https://github.com/fractalsynapse/arcnexus/issues/774). |

No research request length, report length, source count, unresolved-question count,
research-history count, Planner document size, or context truncation cap has an
approval entry. Such limits are not authorized.

## Isolated prioritized concurrency experiment

EXPERIMENT-809 applies only to the disposable #809 feature attempt. Allow 30 minutes
of wall-clock time from starting the feature task to verified isolated staging
delivery. Measure preparation and linked Plan and Architect work separately.
Stop at the cutoff or first unrecoverable blocker, confirm that the receipt and
worker stopped, and preserve the candidate, checks, journal and failure evidence.
This records the human architect's explicit approval of this exact entry in
the #861 experiment conversation for the rule in [recovery](../../docs/plans/recovery.md).

## Isolated Experiment D milestone duration

Each milestone in the isolated #809 functional exercise has a maximum elapsed
time of 30 minutes. Measure from the start of the milestone through completion
on the same receipt, including repairs and resumptions. The human architect set
the per-milestone scope and confirmed on 2026-12-22 in the #861 experiment
conversation, “That 30 minutes should be a maximum time limit.” This leaves
the separate timed feature delivery rule above in force.

## Project engineering admission and milestone clocks

On 2026-12-27 the human architect approved the #861 execution redesign in
the Codex conversation. "Start at one active agent per project. Allow live
positive-integer changes, including four. Treat 15 minutes as a performance
target and 30 minutes as the hard stop."

Count Director, steward, Reflection and council turns. A reduced limit prevents
new admissions until capacity returns. Independent provider limits still apply.
Deterministic checks consume no agent slot.

"Start the first clock at task submission, later clocks at dispatch before setup.
Include supplier waits, conflicts, recovery and self-review. Charge the final
council and delivery to the last milestone. Report queue time separately."
Measure elapsed time including all non-agent work and Reflection. Never renew a
deadline during repair, resumption or graph revision. Stop the attempt at the
first hard deadline or unrecoverable blocker. Retain the separate #809 final
delivery requirement.

## Milestone efficiency target

On 2026-12-27 Adrian requested “greater than 0.5 as a target” for milestone
files modified per minute. Compare strictly above 0.5. This is an advisory
scorecard measurement only. Report lines added and deleted per file and per
minute alongside it. Never use file count or diff size as acceptance evidence.

Adrian authorized a separate isolated attempt on 2026-12-27 to “resume
Experiment D at milestone 4 with all agents on Sol, concurrency one and a
fresh 30-minute hard limit per milestone.” Retain the preceding stopped
attempt and charge the new trial from the operator's launch before setup.
Ordinary recovery, repairs and worker replacement retain their deadlines.
