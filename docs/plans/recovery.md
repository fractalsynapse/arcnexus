# ArcNexus recovery and continuous self-improvement

Part of #842. Begin at staging `df23349467831a9691238a2ec5a0fb7f0528ace9`.
Use the [review](../review.md) for the diagnosis and the [qualification rules](self-development-mvp.md) for delivery.
The goal survives loss of the Codex conversation. Restore it by following this document through phase 13.

Use the [Architect performance baseline](architect-performance.md) to compare unguided assessments, approved changes and measured effects.

Current catalog state is 32 components, 202 activities (201 model and 1 host-only)
and 11 roles. Retained experiment records below use the operation terminology of
their time; Issue 842 (#854) replaced it with scoped Bash, Data and Service grants,
so the active steps use grants. Three-round live qualification remains **0/3**.

## Decision gates

Use issue-linked Codex bootstrap repairs until ArcNexus can perform the work. Keep them distinct from agent-authored features. Preserve locked approvals and activity grants. Author behavior in the catalog. Keep the evaluator's answer key outside project history. Supply no operator feedback to unguided assessments. Run only experiments that still meet expectations. Stop a known failure immediately, retain evidence, diagnose and verify repairs before a clean attempt. Never merge experiment candidates into shared staging. Refine staging delivery has since landed (#686); production `refine --rounds 3` qualification, managed deployment and live promotion remain deferred.

0. **Reproduce.** Record exact source, guide, model, history, provider, publisher, checks and deployment identities. Verify actual Sol and Astra 6.2 support without fallback. Compare Luna Reflection separately. Preserve both five-round trials from `2152dd95` and `84754466`. The historical database owner and current db-app are distinct. Reconcile ownership by reviewed transfer before migration work.
1. **Repair.** Replay the rejected comparative citations from rounds 2 and 4, incorrect quotation and directory errors, worker interruption, unauthorized references and cross-revision comparisons. Preserve completed work during local correction. Require original project observations and searchable, duplicate-free proposals.
2. **Discover.** Use Git and project PostgreSQL as authorities. Derive typed Data SDK and MCP queries for scoped summaries, checks, handoffs, costs, repairs, adoption and effects. Expose captured repository search, sections, changes and ownership without loading whole transcripts. Keep unchanged implementation findings out of routine investigation until relevant inputs change.
3. **Simplify.** Audit all 32 specifications. Consolidate reusable roles and standards, retain local activity procedures and remove duplicated authority. Support checked transformations across files, exact host-rendered approvals and legacy full-file responses. Director alone sequences assignments. Resolve ARC-22 and ARC-28 and related locks before changing those obligations.
4. **Optimize.** Architect discovers independent opportunities from both source and outcomes, diagnoses causes, batches every supported correction and defines follow-up evidence. Reflection proposes architectural changes only. Separate catalog discovery, examined evidence, decisions, landings and effects. Use scoped guide checks, reserving assembled engineering checks for Task Run.
5. **Blind test.** Use privately scored structural deficiencies in empty-history and retained-history projects. Require independent useful changes beyond existing proposals, verified landing and recognition on follow-up. Measure missed and unsupported findings.
6. **Reuse context.** Keep compatible steward turns in one ephemeral App Server thread per contribution. Rebind grants each turn. Separate components, independent review and incompatible authority. Prove interruption, cancellation, model changes and recovery from the journal with a fresh thread when necessary.
7. **Compare composition.** Hold acceptance, input and model constant across separate sessions, compatible continuous turns and consolidated engineering. Preserve documented intent, red regression, focused green, self-review and independent verdict. Select by accepted results, time and repeated work.
8. **Prove learning.** Run a disposable PostgreSQL producer and migration supplier task with a real predecessor and unfinished receipt. Reflect, run unguided Architect, adopt changes and repeat from equivalent source and fixture state. Verify the targeted improvement without weaker acceptance.
9. **Measure economics.** Vary one supported profile at a time against the accepted capable-model reference. Include retries and escalation. Prefer verified quality and cost per accepted outcome. Retain the reference when improvements are uncertain.
10. **Qualify.** Exercise objective and goal-only planning, architecture and strategy-only Direction independently and together. Reject unrealistic critical paths. Prove provider rebuild, restart, cleanup, immutable predecessor, fixture continuity, fenced publication and worker recovery.
11. **Deliver #809.** Use the acceptance below. Confirm deployed focused work progresses before the same controlled background receipt finishes.
12. **Deliver #810.** Use #809 on that project. HIST-1 through HIST-5 cover the journey, preview, interactive desktop, evidence and usability respectively. Record actual unfamiliar-viewer comprehension separately.
13. **Qualify delivery.** Compare direct benchmark, failed runs, bootstrap, blind trials, learning, context reuse, profile results and both live deliveries. Distinguish deterministic tests, provider, inference, independent review, human acceptance and deployment. Schedule shared staging separately with the maintainer.

Measure elapsed, model, preparation, check, wait and publication time. Report activation input, cached input, output, repeated reads, files and responsibilities affected, repairs, handoffs, proposal adoption and verified effects. Preserve unknown costs. Record criteria, checks, candidate and deployment identities in project evidence.

## Preserved mission

The two deliverables are **#809 prioritized concurrency** and **#810 the Plan file history storyboard and native-cursor demo**. ArcNexus must author, test, independently review, land, and run both features on isolated staging through its own focused Plan → Architect → Run workflow. Deliver prioritized concurrency first. Then use it to deliver the storyboard on the same project while a controlled background receipt remains unfinished.

## Baseline and experiment rules

Start by resolving the database cutover and publisher checks that blocked the live Coordination-to-Database handoff. Verify those repairs in isolation before another feature attempt.

- Compare both runs with the Codex reference build from `904fddc8317c3922445a4fd625354ec627711f56`. Record the exact agreed intake and each approved repair commit for every attempt. Keep benchmark and partial feature implementations out of the new intake.
- Both feature attempts have their own 30-minute wall-clock limit from starting the feature task to verified isolated staging delivery. Stop and record a failed attempt at the cutoff or at the first unrecoverable blocker. Verify the receipt and worker stopped. Preserve its candidate, journal, checks, and failure evidence. Diagnose and verify the repair in isolation before starting another attempt. Record preparation and linked Plan and Architect timing separately.
- Use authenticated, project-scoped operator MCP. Confirm the disposable Git target, staging revision, admitted Linux provider, matched gateway, Launcher and Host, guarded publisher, and retained evidence access before launch. Leave shared staging and managed ArcNexus untouched. Skip Refine. Reserve the final live staging Plan → Architect → Run and merge for a later user-monitored run. Production promotion and publication remain maintainer decisions.

## Experiment D execution tracks

Keep the two scorecards separate. Both tracks use isolated staging, the same
[feature acceptance](#feature-809--prioritized-concurrency) and the
[accepted timing rules](../../.arc/architecture/accepted-limits.md#isolated-experiment-d-milestone-duration).

**Engineering development.** Reuse the accepted Plan and Architect receipts.
Verify the objective, goal, contract and registry against their recorded
revisions before starting. If they no longer apply, identify the changed
prerequisite and resolve it separately. Submit only `task run "<focused goal>"`
with the complete acceptance. The Director creates the execution strategy.
Do not regenerate objectives or architecture as part of each engineering retry.

Start the first milestone clock at submission. Include admission, agent work,
tool calls, verification, pauses, recovery and non-agent work. Advance only
to an already scheduled next milestone after its predecessor completes.
Keep final review, corrections and delivery on the final milestone clock.
A new position for a rejected criterion cannot extend its deadline. Stop at
the first failed window and preserve the receipt, candidate and journal.

**Final qualification.** After independently verified engineering delivery,
exercise the [focused workflow](#focused-workflow) with fresh, linked Plan,
Architect and Run receipts. Demonstrate all three completing ahead of the
same unfinished background receipt on the deployed isolated runtime. Verify
its subsequent resumption. Preserve the baseline refusal, deployment checks,
operator confirmation and all remaining #809 measures. Measure Plan and
Architect separately and enforce the full feature delivery limit from Run
submission through verified staging. Engineering results alone cannot qualify
the feature or authorize #810.

## Focused workflow

1. Open a feature work record through the existing collaboration workflow. Capture the operator outcome, acceptance criteria and known failure cases. Link the approved Plan objective and goals, exact Architect decision, and Run instruction to their receipt IDs and evidence.
2. Plan writes objectives and goals. Architect writes the architecture files that define standards, component ownership, dependencies, activities, grants and verification. If Architect lacks a command or capability required for its next revision, it may request it through Task Run. Approve exact architectural changes before adoption.
3. Director turns the approved input into a strategy of assignments and dependencies. The Host runs each assigned component’s complete declared activity sequence. Stewards route routine failures to the accountable activity and supplier answers to the waiting steward. Direction is engaged for initial strategy, an explicit need for information or a plan change, or independent rejection.
4. Advance from scoped owner evidence to assembled checks after self-review, independent review and guarded publication. Verify the actual landed commit, required staging checks, exact running runtime images, and the deployment through the isolated operator endpoint. Retain route, timing, tokens, attributable cost where measured, check exits and evidence. A future `focus` command can follow the trials.

## Feature #809 — Prioritized concurrency

**Outcome.** Independent hosted Plan, Architect, Task Run and background receipts can progress on one project. A focused Plan, Architect and Run can all finish ahead of the same unfinished background receipt. The operator can see and act on exact receipts during that overlap.

- **Coordination and Workflow.** Implement durable admission with authorized outage work first, then focused work, then background work. Within a priority class pick the earliest eligible receipt. A focused prerequisite inherits the feature’s priority. Capture independent inputs, workspaces and fenced writers. An unanswered approval releases capacity while retaining its exact gate. A background receipt yields at the next completed phase or goal boundary with reconciled effects, then resumes the same receipt, cursor and pinned inventory. Refresh affected pending work when staging advanced and retain completed observations and approvals that still apply.
- **Schema and execution.** Coordination authors its migration and proves continuity. The Host confirms the checkpoint and supplies a read-only exact predecessor through the approved Compose provider. Use historical public interfaces until upgrade. Apply the canonical series to that fixture and preserve the unfinished receipt and ledger. Verify read and claim paths with real API, MCP and Host roles. Reuse admitted provider capacity and recover the exact receipt after worker loss. Test supplier return separately on a genuine foreign dependency, preserving the supplier identity and previous checkpoint through producer repair.
- **Within a hosted Run.** Allow concurrent independent milestones. Keep each milestone's activities sequential, respect dependent goal order and retain standalone SQLite sequencing. Cross-receipt priority remains the feature under test.
- **Commands, gateways and Web.** Expose priority and capacity, dependency, approval and publication waits through the existing receipt surfaces. Confirm scoped operator actions and sibling isolation through the built Web app.
- **Publication.** Release preparation and verification may overlap. Effects against the same target ref continue through the existing guarded publisher. Verify one successful landing on a shared target head, refusal of a stale competing candidate, and fresh affected evidence and review before that candidate can land against the new head. Keep review evidence, tree, parent and provider confirmation bound to the candidate.
- **Acceptance.** First capture the baseline refusal of a valid focused request while a background receipt owns the project. Then verify focused Plan, Architect and Run completion while the same controlled background receipt is unfinished. Exercise exact approval preservation, competing claims, worker loss, receipt isolation, inherited priority, earliest eligible ordering, trusted outage admission and the guarded publication race. Test the accepted project, coordination, direction and workflow boundaries, including the original review scope for PRJ-17, CO-2, CO-21 and DI-16. Any further locked amendment requires its own exact approval. Drain old-runtime work before switching the disposable deployment. Repeat the decisive operator checks on the deployed isolated runtime.

## Feature #810 — Plan file history storyboard and native-cursor demo

**Outcome.** An unfamiliar viewer can follow the captioned demo in the sample ArcNexus project, identify the earlier revision they opened, and explain why it is read-only. ArcNexus uses the priority capability delivered by #809 to build this feature while a controlled background receipt is unfinished on the same project.

- **Web and storyboard.** Version the storyboard, sample fixture, preview and browser assertions under HIST-1–5. Start on Plan, open its run menu, select an earlier run, and open that run’s goal. Assert the exact captured revision, distinct historical goal text and a disabled **Edit** control. Current and historical fixtures must have different content so a wrong revision fails visibly. Exercise the built application.
- **Execution and Host.** Use the approved `web-app` Testing activity desktop binding and the pinned Linux runtime through the existing MCP relay. Codex observes screenshots and uses scoped X11 pointer and keyboard actions on a private display. Record headed Chromium through FFmpeg with the real cursor. Verify visible pointer travel and application response, interruption cleanup, and rejection of input from another receipt. Retain the exact storyboard, build and runtime identities.
- **Coordination and gateway.** Retain the original recording, manifest and executed assertions under the existing evidence identity. Authorize retrieval after worker exit. Expose the manifest through project MCP and playback through the authenticated execution evidence view. Link the captioned clip to the original take. The independent reviewer traces the application build, storyboard, runtime, assertion results and recording.
- **Acceptance.** A reviewer retrieves and plays the original after the worker exits. Verify the actual marked interaction and readonly goal result in the video and captured assertions. An unfamiliar viewer follows the captioned walkthrough in the sample project and identifies the revision and read-only reason. Land on isolated staging and repeat the journey using the deployed runtime.

## Evidence and definition of done

- Watch exact receipts from retained cursors. Check owner handoffs, recorded intent, expected failing regressions, real check exits, independent verdicts and landed commits. Record successes and friction with the affected criterion, complete evidence, timing, token usage and next accountable action. Preserve original failures when repairing a receipt. Record separately authorized, issue-linked bootstrap repairs separately from ArcNexus-authored feature delivery.
- Both features need verified isolated staging landings, both must run on the approved isolated deployment, and the journals must show ArcNexus carrying each through its own workflow. The second run proves use of the first feature. After the last execution-path change, qualifying focused contributions include the receipt-status, storyboard-preview and recording-playback slices. Keep qualification evidence that requires a full Refine inventory separate from these attempts.
- The original source is the earlier chat message titled **ArcNexus self-development · Prioritized concurrency and the Plan file history demo**. This saved copy carries forward its full engineering scope and incorporates the subsequent isolation, role separation and 30-minute requirements.

### Early Phase 6 slice · same-activity corrections (#842)

Keep a compatible App Server thread and its scoped tool relay through response
validation. On rejection send the correction context, retain per-turn evidence
and subtract prior cumulative usage. End the scope on acceptance, failure,
cancellation or incompatible authority. A worker restart uses the full captured
request. Verify this with the retained quotation mismatch before attempting
cross-activity continuity. Separate replay setup from the measured repair turn.

#### Citation replay at `e12e7640`

Receipt `f68be925-deca-42d1-9d41-974384d78c79`, event `351907`, rejected
the excerpt for `coverage[0]` in the Architecture component. Both isolated
GPT-6.2 Sol corrections passed the complete assessment validator and preserved
proposal `faf20be6`. These measurements cover the correction only.

| Correction | Seconds | Total input | Cached | Uncached | Output | Tool calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Historical fresh thread | 14.722 | 148,710 | 109,184 | 39,526 | 427 | 6 |
| Isolated fresh thread | 14.103 | 141,587 | 115,072 | 26,515 | 390 | 5 |
| Isolated continued thread | 6.043 | 76,518 | 37,632 | 38,886 | 222 | 1 |

The original ephemeral thread had expired. A separate setup turn loaded the
original request and rejected answer in a read-only fixture (11.480 seconds,
37,772 uncached input, 431 output, six tool calls). It could consult sources.
The correction reused that thread and sent 662 bytes instead of 115,938.
Its first inference reported zero cache hits on 37,994 input tokens. The
second reported 37,632 cached out of 38,524. Per-inference sums matched
the difference in cumulative thread usage. This pair shows faster correction
and fewer reads, but higher uncached usage than the fresh replay. It cannot
establish typical savings or isolate the cause of the cache miss.

### Phase 6 · contribution continuity (#842)

Reuse a managed conversation across consecutive compatible steward activities in
one assignment. Rebind grants on every turn and retain each activity's own
instructions, checks, observations and usage. Leave the thread on handoff,
interruption, incompatible inputs, independent review or Reflection. Recover
from the existing checkpoint with a complete request. Measure the first
inference of each turn separately from whole-turn cache utilization. Compare
equivalent isolated work with separate threads and retained context.

#### Managed App Server experiment on GPT-6.2 Sol

The read-only fixture used the isolated `e12e7640` capture, Codex CLI 0.177.3,
and the managed Linux executor from `014a57d5` with the repair branch Host
adapter and Launcher. Each turn had to call its own distinct list operation
and return every label in order. A new thread received the earlier labels in
its input. The continued thread had to remember them. Both treatments used
the same activity relay and passed all three turns.

| Testing → implementation → self-review | Threads | Turn time | Total input | Uncached input | Output | First inference cached | Overall cached |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Separate | 3 | 16.949 s | 129,254 | 45,414 | 296 | 31.0% | 64.9% |
| Continued | 1 | 10.739 s | 101,803 | 11,051 | 252 | 76.9% | 89.1% |

First-inference utilization divides the sum of reported cached tokens on each
turn's first inference by the corresponding sum of input tokens. Overall
utilization uses all inferences. Both exclude unpaired counts and expose
missing turns. A zero denominator yields unknown. Replay of the six raw
transcripts matched these measurements. Continued turns used thread
`01a2717d-c43f-7140-ad5f-d13a72b741a4`.

This single pair used short synthetic activity tasks with project references.
It excludes provider setup and teardown. Cache availability differed on the
first turns. The results establish continuity and operation switching.
Engineering acceptance, live worker replacement and representative economics
still require separate evidence.

### Phase 6 · named conversations (#842)

Use the captured activity's optional `conversation` identifier to select a
thread within a contribution. Bind every turn to its own approved model,
reasoning and current grants. Never infer a new profile from usage or
a model request. Park idle groups during other groups and supplier work,
and allow terminal Reflection to use its own declared group with read-only
grants. Preserve separate independent assessment, complete recovery
requests and receipt cleanup. Compare separate and shared conversations
with fixed and changing models in an isolated read-only fixture. Require
correct output, current-grant enforcement, confirmed model transitions and
reconcilable per-turn usage before any engineering experiment.

#### Named-thread trials on the isolated managed App Server

Read-only synthetic testing, implementation, review and terminal Reflection
turns each had to call the current list operation exactly once and return the
correct code and cumulative labels. Each fresh thread received the previous
labels directly. A retained thread had to use its conversation. Only the
captured activity bindings in the fixture were varied. Sol denotes
`gpt-6.2-sol` and mixed alternates Sol and `gpt-6-luna`, starting with Sol.
The second wording explicitly asked for the prior answer's array plus the
new label and stated the expected length. Compare only within wording.

| Wording and treatment | Correct turns | Native seconds | Uncached input | Output | First / overall cache |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original, separate Sol | 4/4 | 22.309 | 24,262 | 413 | 66.7% / 84.5% |
| Original, shared Sol | 4/4 | 14.878 | 11,416 | 329 | 81.7% / 90.5% |
| Original, shared mixed, stopped | 1/2 | 8.936 | 18,775 | 181 | 41.9% / 78.5% |
| Explicit, shared mixed | 4/4 | 22.052 | 48,989 | 282 | 41.9% / 72.5% |
| Explicit, shared Sol | 4/4 | 28.693 | 11,335 | 310 | 81.7% / 90.6% |
| Explicit, shared Sol with supplier, producer only | 4/4 | 14.534 | 11,608 | 314 | 89.7% / 90.3% |
| Separate supplier turn | 1/1 | 5.478 | 4,951 | 96 | 66.6% / 87.3% |

The first Luna turn omitted the prior label despite a confirmed switch
on the same thread. Retain that failure. With explicit wording the three
switches passed on `01a271a2-6f28-7c63-864f-13bfcc14d0db`. The first
switch got zero first-inference cache hits. In the handoff fixture the
producer resumed `01a271a3-ce6c-7743-899f-31a7835b551c` after the supplier
used `01a271a3-e3dc-7c02-8b1a-136d3c095cc2`. This exercised managed
turns and real MCP rebinding with synthetic operations, outside Director
scheduling and any actual migration. Input, cached input and output totals
reconciled with per-inference reports for every observed turn.

The timings exclude provider setup and teardown. Cache state and latency
varied across single samples. Keep shared Sol engineering and separately
named Reflection in the catalog. The test supports making cross-model
sharing available without assuming a billing benefit or qualifying
engineering work. No feature execution or Refine was involved.

## Review follow-through for #842

Track the [original review](../review.md) against the decision gates above. Keep blind evaluation keys outside the project. Verify capabilities and subsequent effects separately.

| Review concern | Implementation and remaining proof |
|---|---|
| Independent diagnosis | Updating examines current structure, grants and execution history. Refining follows supplied feedback. Cold assessment and follow-up reached isolated approval on 52695b5c and 0c3ccf2e. See the [retained-history comparison](architect-performance.md). Require discoveries beyond the queue even on empty history. Blind previews cannot prove adoption. |
| Oversized specifications | Keep invariants in purpose, shared procedure in roles and standards, local decisions in activities, captured grants and commands and compatibility in contracts. All 32 specifications were reviewed. Use the repository query with `structure: true` to compare field sizes and locate repeated paragraphs across purposes, roles and activities. |
| Authoring and authority | Architect owns structure and one exact checked guide batch. Director owns assignments. Only a missing command or capability blocking the next revision can trigger the prerequisite route. Preserve approval, ownership, catalog, lock and handler checks. Separate ordinary guide validation from engineering delivery. |
| Retrieval | Use Data SDK surveys, economics, comparison, scorecards, grouped findings and original events alongside Git activity bindings, roles, changes and excerpts. The activity survey links refusals and changed files to contributing activities. Economics separates first assembled acceptance from publication and counts repairs and escalation. Inspect repeated assignments, supplier returns, checks on unchanged inputs, unavailable evidence and neglected components. Derive views from project records. Missing evidence remains unknown. |
| Reflection and recovery | Terminal Reflection investigates the contributor’s own decisions and workarounds. Require an architectural adjustment, expected outcome, repeatable comparison and original citations. Preserve accepted proposals through corrections. Retain the round 2 and 4 replays, incorrect quote, watched directory, interruption, authority and field repair cases for affected changes. |
| Decisions and effects | Derive findings from proposals and decisions. Revisit implementation dispositions on relevant input changes. Compare equivalent work across guide revisions. Measure reach and attributable effects separately from file counts, coverage, approval and landing. |
| Configuration | Verify effective runtime models. Sol and Astra profiles select GPT-6.2. Domains own migrations and the DB app applies them through Database. Preserve historical identities and test the real predecessor, ledger and unfinished receipt. |
| Experiments A and B | Keep mechanical regressions, exact transformation, historical discovery and comparable evidence gates. Use fresh unguided assessments on frozen inputs. Measure successive inferences, initial and total cache, retrieved context, answer size and substantive decisions. Reject savings from weaker validation or superficial changes. |
| Experiments C and D | Named conversation trials cover compatible reuse, switching and supplier return. The paired PostgreSQL effort did not prove delivery. Coordination and Database offer the optional `integrated` sequence for settled work, with separate self-review. Phase 7 still needs equivalent separate, shared and consolidated engineering treatments with independent acceptance. Phase 8 requires an accepted producer and supplier exercise, actual Reflection, blind diagnosis, approved adoption and an equivalent repeat showing improvement. |
| Economics and Experiment E | Phases 9–13 remain open. Compare model profiles including correction and escalation cost per accepted outcome. Require focused strategy qualification, both original isolated deliveries within their respective budgets, human usability evidence and clean cycles. Keep the benchmark separate. Production `refine --rounds 3` qualification and Release remain subsequent work. |
