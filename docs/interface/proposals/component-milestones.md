# Independently executable component milestones

Issue #861, local exploration under PRJ-18 from
`e732f31704d16afb90af36f610007da07ce449c8`. This is the coordinated amendment
for the architect's December 27 execution redesign. Each replacement must pass
its acceptance cases before activation. Existing receipts keep their original
authority. Drain them and verify recovery before cutover. Neither a local edit
nor a test grants staging or production authority.

## Acceptance changes and evidence

The rows identify separate observations from the retained #861 Experiment D
evidence under `861-experiment-d/preflight`. Replays use the original receipt
and its continuations once. Do not sum durations across these observations.

| Observation | Contract change | Required proof |
| --- | --- | --- |
| testflow, 892 seconds before the Database request. Four of seven D6 requests targeted Database. | CO-33 and Database transfer schema and continuation evidence to each domain. The DB app registers contributions. Database owns the transaction, manifest, privileges and ledger. | Compare deployed SQL bytes, digest and order. Upgrade an immutable predecessor with an unfinished receipt. Independently exercise a genuine foreign supplier and return. |
| cross-milestone-audit, eleven original nodes grew to eighteen. Five original assignments accepted. | DI-6 and WFL-16 replace positional insertion with a versioned graph. Use Team ownership and declared capabilities. Only unmet delivery prerequisites add edges. | Reject cycles. Dispatch ready siblings in stable order. Preserve completed nodes through evidence-backed revisions. Reuse applicable strategy without importing implementation. |
| architecture-review, six preparatory positions consumed 53.1% of Run. director-d spent 879.9 seconds in preparation. | ARC-25 and ARC-31 capture sequences, services, exclusions, consumers and exact checks. Provision on dispatch. Record preparation as elapsed work. | Missing external inputs stop before inference. Start only the dispatched environment. Show original behavior delivered separately from work performed. |
| D6 switched threads on 18 of 80 transitions, 14 across workers. qualified-d2 lost a worker. | EX-11 and WFL-15 retain one task branch, one fenced child worktree and one native steward thread per node through Reflection. | Recover the original account and native thread or hold. Rebind current permissions. Exercise conflict repair and uncertain merge recovery without replacing sibling state. |
| Repeated namespace denials and unavailable PostgreSQL | EX-16 and EX-40 through EX-44 add Service alongside Shell and Data. One approved Compose project per milestone with private state. | Run two real concurrent projects. Exercise authorized diagnostics and migration on restart. Refuse foreign projects, arbitrary files, daemon access and persistent writes. Keep the frozen predecessor independent. |
| D6 recorded 89 tests and 35 builds. | ARC-25 moves mandatory checks after self-review. Capture intent and baseline early. Permit diagnostics throughout. | Replay only approved test inputs against the predecessor. Require every predicted failure and applicable green check. Reuse exact builds and invalidate affected inputs. |
| survival-d exceeded the deadline after repair. | Workflow and Coordination persist node clocks and fenced agent admission under the [accepted limits](../../../.arc/architecture/accepted-limits.md). | Exercise live CLI, API and Web changes during concurrent work. Recover without renewing clocks. Retain queue and overlap intervals separately. |
| Supplier waits and recurring corrections | Reflection evaluates each delegation in the same conversation with read-only tools. | Attach requester, supplier, capability, cause, predictability, wait, repeated work and corrections to a proposal. Preserve evidence when aggregating. |
| Assembled review and delivery | VI-1, VI-3a and WFL-15 through WFL-17 run independent read-only council turns alongside final checks. PRJ-19 replaces the personal review choice with guarded staging after unanimous acceptance. | Security, performance, code quality, test coverage and extensibility assess the same tree. Collect every verdict and check before correction. Preserve repository-required reviews, CI, publication reconciliation, deployment checks and separate production authority. |

The first live exercise after deterministic qualification is #809 under
[recovery](../../plans/recovery.md#feature-809--prioritized-concurrency).
Cross-receipt priority belongs to that exercise. Within a hosted Run, unrelated
milestones may overlap. Each milestone retains sequential activities and
dependent goals preserve order. Record non-inference App Server recovery,
native confinement, Compose, real PostgreSQL, built applications and hosted CI
separately. An unavailable gate remains open.
