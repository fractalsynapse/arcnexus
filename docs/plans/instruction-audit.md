# Effective instruction audit

**Status: original audit baseline; implementation in progress under issue #864.**
The original audit and proposal snapshot changed no instruction, contract, registry
or plan file; its only tracked addition was this document and no inference run was
started. Delivered changes and measurements are recorded in Implementation status.

- **Audit baseline:** staging `92fe9377e3f767d8cbfe853034102195c4679b0f` (2026-12-28), clean checkout. Re-rendered at staging `85b4b67c1bf4eb0caab4f499ed0a0761b1c5f47b` (2026-12-29): the same 201 model prompts and 5,741,594 total characters; upstream #863 is included.
- **Audit date:** 2026-12-29.
- **Related:** [review.5](../review.5.md) recommendation 1 (audit the complete effective
  instructions), [recovery](recovery.md) phase 3 (`Simplify`: audit specifications,
  consolidate reusable roles and standards, remove duplicated authority), and
  [self-development qualification](self-development-mvp.md) (`inspect` parity).
- **Working evidence:** gitignored `.audit-work/` (rendered prompts, measurements,
  `doc-drift.md`, `retired-refs.md`, `duplication.md`).

## Implementation status

The approved plan is tracked in [#864](https://github.com/fractalsynapse/arcnexus/issues/864).
This section is updated as deliveries land; the audit findings above remain the
original snapshot at `92fe9377e`.

- **Delivery 1 (merged in #865):** P0 and P3 — mode-specific reviewer response schemas,
  mode-aware Reviewer guidance and references migrated to captured council activities.
- **Delivery 2:** P1, P2, P4, P10 and P11 — role and Planner retired-wording rewrite,
  model-facing activity terminology, historical research-report annotation, documentation
  drift corrections, historical banners for retired guides and the specification guard
  against retired guidance vocabulary. The current `prompt-practices` authoring-guide
  rewrite remains with Delivery 4.
- **Delivery 3:** P5, P6 and P12 — capability-scoped write, verification and routing
  protocol modules; role de-duplication for the five affected roles; consistent
  TypeScript-standard attachment; earlier worked scripting reference.
- **Delivery 4:** P7, P8 and P9 — actor-appropriate local-work and trimmed shared
  guidance strings; compact component index with default contribution owners and
  unique integrated names; parallel compaction of Planner and Director planning
  guidance and requested-activity targets.
- **Prompt re-render after Delivery 4:** 201 model prompts total **5,101,625**
  characters, down from **5,741,594** (−639,969, −11.1%); average 25,381 from
  28,565. Research averaged 18,292 (from 26,582), review 27,929 (31,832),
  implementation 31,032 (33,746), testing 36,161 (37,293), documentation 27,099
  (28,624), planning 32,078 (41,092) and reflection 12,178 (13,156). The
  Execution historical research inbox fell from 9,164 to 1,768 characters, and
  the component index averages about 3,050 (from 4,017). Director guidance kept
  all 37 requested-activity targets. Attachment validation found write modules
  exactly on `arc-edit` activities, TypeScript on every implementation, testing
  and review prompt, verification on write/review, routing where request or
  routing commands exist (Architect updating/refining remain investigation-only
  by the approved scoping), and core-only for research.
- **Live scorecard gate:** pending controlled Experiment D runs.
- **Live trial follow-up (2026-12-30):** the first clean isolated Experiment D
  trial accepted five contract/release nodes, but reached the hard deadline at
  `isolated-host-preflight` after host Testing switched a prediction from Compose
  to the supervised suite and the obsolete prediction could not be withdrawn.
  Elapsed was 3,713,555 ms, reported input 26,121,461 and uncached input
  1,198,006; no production behavior was accepted and the gate is not met. The
  baseline and failed-run evidence remain preserved outside source. The follow-up
  clarification requires Testing to confirm the final captured suite and command
  before recording a prediction.
- **Follow-up trial after #869:** accepted the four contract reviews but reached
  the hard deadline at `coordination-admission` (four original coordination
  behaviors in one 15-file milestone, 0.49997 files/min). Elapsed was
  3,819,845 ms, reported input 37,902,884 and uncached input 1,048,973; no
  production behavior was accepted and the gate is not met. The initial plan
  contained fourteen milestones. The next correction keeps production milestones
  to one original behavior and plans only the smallest production slice with its
  required contract prerequisites.
- **Pre-authorized binding attempt:** delivering the exact Coordination catalog
  binding upstream without the surrounding contract/stack changes blocked the
  next isolated trial at hosted capability prerequisite `Missing scoped service
  for npm run format:check`; that delivery is reverted and the trial failure is
  preserved.
- **Combined accepted scope attempt:** delivering the accepted trial
  contract/registry amendments together with the Coordination binding still
  blocked immediately at `Missing scoped service for npm run format:check`; that
  combined delivery is reverted. The binding needs a corrected
  architecture/stack decision, not just the accepted contract context.
- **Inventory-service attempt:** allowing inventory checks to bind a scoped
  service and giving Coordination's format/lint checks the `tests` service still
  blocked at `Missing scoped service for npm run format:check`. Capture shows
  the real cause: removing `testing` from `optionalDuring` leaves its granted
  npm shell commands without any permitted verification check, so the Host
  cannot provision a route for them. This delivery is reverted; restoring
  testing's inherited optional checks (or binding the tagged PostgreSQL check
  directly with fixture+service) is the corrected direction.
- **Fixture-service correction:** keep `testing` in `optionalDuring`, allow a
  private-fixture check to bind the Compose `tests` service, and bind the tagged
  PostgreSQL check directly to both fixture and service; the trial will verify
  this root-cause correction.
- **After the fixture-service trial:** the run accepted four contract reviews
  and reached `isolated-publisher-preflight`, but that milestone was a two-file,
  passing characterization whose evidence required Host-supplied publisher
  runtime, binding and ref observations outside the captured `tests`/`postgres`
  services and grants. It stopped at a clarification; no production behavior
  was accepted, and elapsed 2,842,809 ms and input 15,529,452 exceeded baseline.
  The plan template now requires a captured failing assertion and final passing
  evidence, forbids Host-only or missing-service evidence, and requires a
  production slice to include the complete change and tests needed to meet
  files/min. Expected improvement: no clarification stop; a production slice
  executable under the captured checks and services with enough files to exceed
  0.5 files/min.
- **After the plan-evidence trial:** the run accepted four contract reviews and
  reached `hosted-receipt-admission` (2 files, 706,723 ms, 0.170 files/min),
  then stopped at a clarification because Testing needed the Host to confirm a
  paused Coordination checkpoint and preflight a check combining the
  broker-assigned private PostgreSQL socket with the read-only predecessor; the
  current provider exposes the execution and verification paths separately.
  Elapsed 2,852,961 ms and input 18,129,818 exceeded baseline; no production
  behavior was accepted. The plan template now groups tightly coupled
  behaviors and requires the missing combined provider to be reported at plan
  time. Expected improvement: no Host-confirmation clarification; a coupled
  production slice whose captured check runs under the available providers and
  whose files exceed 0.5 files/min.

## Summary

- The catalog declares **32 components and 202 activities**: 201 model activities and one
  host-only procedure (`delivery/release`). All 201 model prompts were rendered through
  `arcnexus inspect <component> <activity> --json`. The host-only procedure was read from
  `delivery.yaml` because `inspect` refuses host-only activities.
- The 201 model prompts total **5,741,594 characters / 646,590 words**; average
  **28,565 characters / 3,217 words**; range **12,890** (`service/reflection`) to
  **53,185** (`direction/planning`). Each is one `request.input` plus three MCP tool
  declarations (`shell`, `data`, `service`); `request.input` is 95.6% of the serialized
  request envelope (`input` + compact `request.options` JSON, 5,741,594 of 6,004,428
  characters).
- **Generic material dominates.** Across all 201 prompts: **Standards 42.9%**, **Role
  21.3%**, scaffold/navigation 26.1% (Component index 14.1%, Contract references 5.0%,
  Activity grants 3.7%, other 3.3%), guidance 5.1%, **Activity section 3.1%** (average 874
  characters; the authored `instructions` inside it average **235 characters**, with 30
  Reflections empty, 171 non-empty and 170 distinct), supporting
  context 1.4%.
- **Shared text is repeated by construction.** There are 10 rendered role texts, 3
  standards combinations and 201 distinct Activity bodies. By design, 85.6% of all prompt
  characters are shared blocks (Standards, Role, Component index, Contract references,
  Human-facing/Actor/Task). A conservative lower bound for *avoidable* restatement is
  ≈771k characters (13.4%): role↔standard restatement ≈401k (7.0%) + guidance fixed
  strings ≈168k (2.9%) + Component-index structural repetition ≈202k (3.5%).
- **The most serious conflict is not wording: the five council review prompts are
  constrained to the research-report output schema.** Because `reviewer.activityFlow.requested`
  now includes `security`, `performance`, `code-quality`, `test-coverage` and
  `extensibility`, the request builder treats them as report requests and attaches the
  `research-report` JSON schema, while the final independent review expects an
  `accepted`/`rejected` `Verdict` and rejects other kinds. This affects the independent
  review gate (5 prompts) and appears to be an unintended consequence of `92fe9377e`
  replacing `assessment` with five requested council activities. Section 5.1.
- **Retired operation-model language survives mainly in shared roles.** 131 of 201 prompts
  contain strong wording from the retired YAML operation/parameter model: all 32
  Documentation, 32 Implementation, 32 Testing and 32 Review activities, both Planning
  activities, and one Execution Research prompt. Two retained Execution research reports
  injected through the Research inbox carry an explicit retired operation list and "no
  mapped arbitrary shell", contradicting the Bash grant every activity now receives.
- **Additional drift is concentrated in docs/contracts**, including the locked CLI contract
  and proposed Agent contract still saying `reviewer/assessment`; `arcnexus inspect
  reviewer assessment` fails against the current catalog. [dev.md](../dev.md) and
  [efficiency-foundation.md](efficiency-foundation.md) carry a stale 2026-11-20 snapshot and
  retired operation terminology.
- **Proposals only.** Section 8 lists proposals tied to the rendered prompts and marks
  which need architect approval. Nothing there has been implemented.

## 1. Method and evidence

### 1.1 How the prompts were rendered

The production inspect path was used for every activity:

```bash
node dist/apps/cli/src/index.js inspect <component> <activity> --json
```

`inspect` resolves the committed capture from the working directory and prints the same
`request` object the Codex boundary receives. Parity is covered by
`apps/cli/tests/integration/request-parity.test.ts` (GW-16/GW-25: CLI output equals the
`Agent.inspectActivity` builder output). Activation calls the same builder
(`packages/agent/src/index.ts:59-76`), refuses unresolved placeholders and supplies the
runtime `TaskContext`. Request construction and section order live in
`packages/architecture/src/request.ts:51-68,120-147`; project tools are declared in
`packages/architecture/src/activity-request.ts:9-31`.

Results:

- 201 of 202 activities rendered into `.audit-work/rendered/` (JSON) and
  `.audit-work/rendered-txt/` (plain `request.input`). The parser partitions every
  `request.input` exactly (0 unparsed characters).
- `request.input` is 95.6% of the serialized request envelope (`input` + compact
  `request.options` JSON); tool declarations are 3.4% and other options 1.0%.
- `delivery/release` is host-only. `arcnexus inspect delivery release` prints
  `Host-only activity: delivery/release` (`packages/architecture/src/activity.ts:50-51`).
  Its procedure is 1,510 characters / 208 words from `.arc/architecture/components/delivery.yaml`
  and states it has "no model profile, model prompt or model-facing operations". The
  host-only preview helper (`packages/architecture/src/activity-preview.ts:43-61`) can
  describe it; the CLI inspect path does not expose it.
- All 201 prompts use profile `gpt-sol` resolved to model `gpt-6.2-sol`, reasoning
  `medium`. 41 use `webSearchMode: live` (32 Research, both Architect activities, both
  Planning activities, 5 council activities); 160 use `disabled`.
- All 201 carry the same 6 unresolved placeholders: `<assignment>`, `<goal>`,
  `<milestone>`, `<acceptance>`, `<evidence>`, `<worktree>`. Tool declarations are exactly
  `shell`, `data`, `service` (1,001 characters of JSON). 37 prompts carry an inspect-time
  `outputSchema`: 32 Research, and — as detailed in 5.1 — the 5 council activities.
- All 201 have `bash` 5.2.15 and `arc-sql` granted. Other grants vary (Table A7).

### 1.2 Measurement definitions

- **Characters** are exact `request.input` lengths; **words** are whitespace-separated
  tokens. Token counts depend on the provider tokenizer and were not estimated.
- Top-level sections were parsed by their authored `## <Name>` / `Source:` markers in the
  fixed render order. **Scaffold** = Actor and project, Task, Capabilities, Contract
  references, Component index, Human-facing messages, Activity grants. **Supporting** =
  Research inbox, Component dependencies, Plan template.
- A **rendered prompt** is the invariant envelope with placeholders. At activation the six
  placeholders are replaced and `TaskContext` may add assignment content and investigation
  or lifecycle data. Those run-specific additions are outside the static measurement.
- **Activity `instructions`** is the authored text inside the Activity YAML; the **Activity
  section** also contains component purpose, constraints and YAML structure.

### 1.3 Reproduction

```bash
mkdir -p .audit-work
node .audit-work/render.mjs          # inspect every catalog activity
python3 .audit-work/analyze.py       # section sizes and composition
python3 .audit-work/make-tables.py   # appendix tables
```

The `dist/` already present in the audited checkout (built after HEAD) was used; `npm run
build` was not rerun during this read-only audit. Working evidence is under `.audit-work/`.

## 2. What the model actually receives

Table 2 lists the 14 top-level sections in render order, their source and role.

| # | Section | Source | Role in the prompt |
|---:|---|---|---|
| 1 | Actor and project | `request.ts:152-158`; `.arc/architecture/project.yaml` | actor type, instruction authority revision, project id (170 chars) |
| 2 | Request, escalate, or delegate | `packages/architecture/src/activity-guidance.ts` | available research targets, escalation/delegation tools, discovery, command hints |
| 3 | Task | `request.ts:276-292` | runtime task inputs; six placeholders in inspection |
| 4 | Activity | component YAML (`activities.<name>`) | component/activity, conversation, activity purpose, instructions, component purpose, constraints |
| 5 | Role | `.arc/architecture/roles/<role>.yaml` | role purpose, responsibilities, role instructions |
| 6 | Capabilities | `request.ts:295-310` | observations, checked-edit roots, supplier ability, publishing |
| 7 | Research inbox | `packages/architecture/src/research.ts:23-45` | retained report index: path, question, summary, consulted date |
| 8 | Component dependencies | `request.ts:185-196` (Director only) | dependency declarations for every component |
| 9 | Plan template | `request.ts:197-199` (Director only) | `.arc/architecture/plan-template.md` |
| 10 | Standards | `request.ts:251-254` | attached standards documents, verbatim |
| 11 | Contract references | `request.ts:313-318` | 22 contract ids with stage and path |
| 12 | Component index | `request.ts:320-349` | owner/assignment eligibility, contribution families, owners |
| 13 | Human-facing messages | `request.ts:159-165` | Markdown/response presentation rule (constant) |
| 14 | Activity grants | `request.ts:219`; `activity-request.ts:49-66` | shell environment, commands, scripts, data resources, services, checks, diagnostics |

### 2.1 Representative assemblies

Section sizes (characters) for one rendered prompt of each type requested by the architect.

| Section | Director (`direction/planning`) | Steward (`architecture/implementation`) | Architect (`architecture/updating`) | Council (`reviewer/security`) | Reviewer (`reviewer/review`) | Delivery (`delivery/implementation`) |
|---|---:|---:|---:|---:|---:|---:|
| Actor and project | 171 | 170 | 170 | 171 | 170 | 170 |
| Request, escalate, or delegate | 10,376 | 1,855 | 1,358 | 1,838 | 2,635 | 1,909 |
| Task | 161 | 161 | 161 | 161 | 161 | 161 |
| Activity | 3,542 | 2,163 | 4,300 | 737 | 704 | 854 |
| Role | 8,250 | 7,049 | 5,539 | 5,856 | 5,392 | 7,049 |
| Capabilities | 269 | 404 | 271 | 274 | 264 | 318 |
| Research inbox | 876 | 113 | 113 | 105 | 105 | 105 |
| Component dependencies | 4,771 | — | — | — | — | — |
| Plan template | 5,324 | — | — | — | — | — |
| Standards | 12,855 | 15,864 | 1,436 | 12,854 | 15,852 | 15,860 |
| Contract references | 1,421 | 1,421 | 1,421 | 1,421 | 1,421 | 1,421 |
| Component index | 4,033 | 4,018 | 4,018 | 4,038 | 4,038 | 4,027 |
| Human-facing messages | 329 | 329 | 329 | 329 | 329 | 329 |
| Activity grants | 807 | 1,460 | 982 | 550 | 1,266 | 1,404 |
| **Total chars** | **53,185** | **35,007** | **20,098** | **28,334** | **32,337** | **33,607** |

The complete rendered texts are `.audit-work/rendered-txt/direction__planning.txt`,
`architecture__implementation.txt`, `architecture__updating.txt`,
`reviewer__security.txt`, `reviewer__review.txt` and `delivery__implementation.txt`;
all 201 are listed in `.audit-work/rendered-txt/INDEX.md` (and the exact JSON output is in
`.audit-work/rendered/`).

- **Director (`direction/planning`)** is the largest prompt at 53,185 chars / 5,554 words.
  Guidance 10,376 (37 targets), supporting context 10,971 (plan template 5,324, component
  dependencies 4,771, Research inbox 876), Role 8,250, Standards 12,855, Activity 3,542.
- **Component steward (`architecture/implementation`)** is 35,007 chars. 45% Standards
  (15,864: protocol 11,219 + investigation 1,175 + TypeScript 2,848 + headers), 20% Role
  (7,049), 6% Activity (2,163). The 183 steward activities range 12,890–46,106.
- **Council reviewer (`reviewer/security`)** is 28,334 chars; all five council prompts are
  within 47 characters of each other. Activity 737 chars, Role 5,856, Standards 12,854.
  They carry an output schema (5.1) and six guidance targets.
- **Reviewer component (`reviewer/review`)** is 32,337 chars: Role 5,392, Activity 704,
  Standards 15,852 (Review also receives `readable-typescript`), guidance 2,635.
  `reviewer/reflection` is 13,737 chars.
- **Delivery (`delivery/implementation`)** is 33,607 chars, like any steward prompt.
  `delivery/release` has no model prompt; its 1,510-char procedure is host-executed.

## 3. Measured size and composition

| Layer | Total chars | Share | Avg per prompt |
|---|---:|---:|---:|
| Standards | 2,465,609 | 42.9% | 12,267 |
| Role | 1,224,978 | 21.3% | 6,094 |
| Scaffold (7 builder/authority sections) | 1,499,176 | 26.1% | 7,459 |
| Navigation guidance | 293,898 | 5.1% | 1,462 |
| Activity section | 175,683 | 3.1% | 874 |
| Supporting context | 82,250 | 1.4% | 409 |
| **Total** | **5,741,594** | **100%** | **28,565** |

### Table A1 — Prompt size and composition by activity type

| Type | Model activities | Avg chars | Avg words | Min chars | Max chars | Standards | Role | Activity | Guidance | Scaffold | Supporting |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| director | 1 | 53,185 | 5,554 | 53,185 | 53,185 | 24% | 16% | 7% | 20% | 14% | 21% |
| council-reviewer | 5 | 28,357 | 3,168 | 28,334 | 28,381 | 45% | 21% | 3% | 6% | 25% | 0% |
| reviewer-component | 6 | 28,876 | 3,236 | 13,737 | 37,730 | 43% | 21% | 3% | 7% | 26% | 0% |
| delivery-component | 6 | 28,324 | 3,197 | 13,062 | 37,055 | 44% | 22% | 3% | 5% | 26% | 0% |
| component-steward | 183 | 28,434 | 3,205 | 12,890 | 46,106 | 43% | 21% | 3% | 5% | 26% | 1% |
| **All model activities** | **201** | **28,565** | **3,217** | **12,890** | **53,185** | **43%** | **21%** | **3%** | **5%** | **26%** | **1%** |

`delivery/release` is host-only and excluded. Scaffold = Actor and project, Task,
Capabilities, Contract references, Component index, Human-facing messages, Activity grants.
Supporting = Research inbox, Component dependencies, Plan template.

### Table A2 — Top-level section sizes across all 201 prompts

| Section | Prompts | Total chars | Share | Avg/prompt | Min | Max |
|---|---:|---:|---:|---:|---:|---:|
| Standards | 201 | 2,465,609 | 42.9% | 12,267 | 1,428 | 15,865 |
| Role | 201 | 1,224,978 | 21.3% | 6,094 | 3,666 | 10,543 |
| Component index | 201 | 807,404 | 14.1% | 4,017 | 3,681 | 4,068 |
| Request, escalate, or delegate | 201 | 293,898 | 5.1% | 1,462 | 444 | 10,376 |
| Contract references | 201 | 285,621 | 5.0% | 1,421 | 1,421 | 1,421 |
| Activity grants | 201 | 214,711 | 3.7% | 1,068 | 506 | 1,644 |
| Activity | 201 | 175,683 | 3.1% | 874 | 425 | 4,300 |
| Research inbox | 169 | 72,155 | 1.3% | 427 | 93 | 9,164 |
| Human-facing messages | 201 | 66,129 | 1.2% | 329 | 329 | 329 |
| Capabilities | 201 | 58,774 | 1.0% | 292 | 258 | 475 |
| Actor and project | 201 | 34,176 | 0.6% | 170 | 170 | 171 |
| Task | 201 | 32,361 | 0.6% | 161 | 161 | 161 |
| Plan template | 1 | 5,324 | 0.1% | 5,324 | — | — |
| Component dependencies | 1 | 4,771 | 0.1% | 4,771 | — | — |
| **Total** | **201** | **5,741,594** | **100%** | **28,565** | | |

### 3.1 Findings

**O1 — Generic standards are the largest cost, and one document dominates.**
`agent-operating-protocol.md` is 11,219 chars and is attached to 167/201 prompts.
`investigation.md` (1,175 chars) is attached to all 201. `docs/foundation/typescript-standard.md`
(2,848 chars) is attached to 90 (Implementation, Testing and Review for 30 components
except Planner and Project). `scripting.md` (9,219 chars) is referenced by
`investigation.md` but attached to **0** prompts. The 34 prompts without the operating
protocol are the 32 Reflections and Architect Updating/Refining.

**O2 — Roles are the second cost and the main carrier of retired wording.**
Average Role 6,094 chars. Largest: designer 10,488 (32 Testing prompts), director 8,195,
systems-engineer 6,986 (32 Implementation), reviewer 5,801 (5 council). A role is authored
once and repeated across every activity that uses it.

**O3 — The authored activity instruction is small.**
The Activity section averages 874 chars, but the authored `instructions` average **235
chars** (max 2,928; 30 Reflections are empty; 171 non-empty, 170 distinct); the rest is
component purpose (avg 332), constraints (avg 110) and YAML
structure. The only exact duplicate is `service/research` and `shell/research`. Activity
section largest: `architecture/updating` 4,300, `direction/planning` 3,542; typical standard
activities 700–900.

**O4 — Navigation/authority scaffold is a fixed tax on every prompt.**
Component index 4,017 chars (14.1%); Contract references 1,421 (5.0%, 22 entries);
Activity grants 1,068 (3.7%). Invariant scaffold = 26.1% of all prompt characters.
Component-index detail is in 4.2.

**O5 — The Director is a category of one with a much larger context.**
`direction/planning` is 53,185 chars: guidance 10,376, supporting 10,971, role 8,250,
standards 12,855, activity 3,542, scaffold 7,191. The other six direction activities are
component stewards.

**O6 — Prompt size mostly tracks role + standards, not component.**
Most components average 28.0–29.3k chars. Outliers: director 53,185; execution 35,873
(its five research-capable prompts each carry a 9,164-char Research inbox); direction
32,410; workflow 29,262; coordination 29,074.

**O7 — Repetition is structural, not accidental.**
Literal scanning found 0 exact paragraph matches across top-level sections of the same
prompt, 0 exact sentence matches (≥70 chars) across sections, and 0 exact role↔standard
paragraph matches; role 4-gram coverage against attached standards is ≤0.5%. The
duplication is **semantic rephrasing and structural repetition**: the same role and
standard bodies are re-serialised in many prompts. One edit to `agent-operating-protocol`
changes 167 prompts; to `designer`, 32; to Component-index code, all 201.

**O8 — Since review.5, representative prompts have shrunk, while the generic share has not.**
[review.5](../review.5.md) reported ~2,300 words (Architect Updating), ~1,916 (Refining)
and **6,912** (Database Research). Current inspections render 2,051, 1,778 and **3,009**
words. Total size is still dominated by Standards and Role; activity-specific content
remains ~3%.

## 4. Duplication and overlap

### 4.1 Structural repetition and avoidable restatement

By-design sharing (same block rendered many times):

| Repeated block | Prompts | Body size | Total chars |
|---|---:|---:|---:|
| `agent-operating-protocol.md` | 167 | 11,219 | 1,873,573 |
| `investigation.md` | 201 | 1,175 | 236,175 |
| `docs/foundation/typescript-standard.md` | 90 | 2,848 | 256,320 |
| Contract references | 201 | 1,421 | 285,621 |
| Component index | 201 | 4,017 | 807,404 |
| Role | 201 | 10 distinct bodies | 1,224,978 |
| Guidance fixed strings | 201/128/137 | see below | ≈168k avoidable restatement (2.9% of prompt chars) |
| Human-facing / Actor / Task | 201 | 329 / 170 / 161 | 132,666 |

By-design shared blocks are **85.6%** of all prompt chars (Standards 42.9 + Role 21.3 +
Component index 14.1 + Contract refs 5.0 + Human-facing/Actor/Task 2.4); with Activity
grants, 89.4%.

The **avoidable** semantic restatement lower bound is **≈569k chars (9.9%)**:
role↔standard restatement ≈401k (7.0%) + guidance fixed strings ≈168k (2.9%). Add
Component-index structural repetition ≈202k (3.5%) and the total is **≈771k chars
(13.4%)**. (A lower bound: many restatements are partial or mixed with role-specific
method.)

Role↔standard restatement by role (weighted chars across prompts):

| Role (prompts) | Strong restatement chars / role instructions | Share of role instructions |
|---|---:|---:|
| planner (1) | 3,802 / 5,055 | 75.2% |
| self-reviewer (32) | 3,222 / 4,994 | 64.5% |
| systems-engineer (32) | 3,476 / 6,413 | 54.2% |
| designer (32) | 3,363 / 9,993 | 33.7% |
| director (1) | 2,388 / 7,756 | 30.8% |
| technical-writer (32) | 1,124 / 4,341 | 25.9% |
| reviewer (5) | 1,302 / 5,371 | 24.2% |
| researcher (32) | 961 / 4,454 | 21.6% |
| **Total weighted** | **401,372** | **— (6.99% of all prompt chars)** |

Representative exact pairs (all verified in the rendered prompts):

- **Escalation** — protocol:132-134 ("Escalate an invalidated strategy... Direction routes
  human decisions and final independent rejection") vs guidance (`activity-guidance.ts:28`:
  "give reason (gap and evidence), question (decision) and criteria (affected acceptance
  IDs)..."). Both in 128 prompts; compatible.
- **Supplier** — protocol:142-149 (supplier links, covering criterion, `distinctOutcome`,
  resume) vs guidance (`activity-guidance.ts:35`: "contract, observable change, criterion
  and evidence... Reuse work by milestone and covering supplier criterion ID"). Both in 128
  prompts.
- **Research** — protocol:136-140 vs guidance (`activity-guidance.ts:52`) vs
  `researcher.yaml:15`; protocol+guidance in 135 prompts; protocol+role in 32 Research.
- **Checked edits** — protocol:39-45 vs `technical-writer.yaml:22`,
  `systems-engineer.yaml:15`, `self-reviewer.yaml:24`; all four in 96
  Documentation/Implementation/Review prompts (protocol+role in 96).
- **`arc-expect`** — protocol:75-79 vs `designer.yaml:27-33`, `systems-engineer.yaml:11`;
  32 Testing (protocol+designer), 32 Implementation (protocol+systems).
- **Repair/rewind** — protocol:122-128 vs `systems-engineer.yaml:19`,
  `designer.yaml:47-49`, `self-reviewer.yaml:18-20`, plan template:70-75; protocol+role in
  128 prompts; Director prompt has protocol+role+plan.
- **TypeScript/design** — `typescript-standard.md:9-10` vs protocol:23-24 vs
  `systems-engineer.yaml:23`; three layers in 30 Implementation prompts, protocol+role in
  Planner/Project (no TS standard).
- **Return shape** — protocol:173-177 restated by every role in the 167 protocol prompts.

### 4.2 Targeted issues

- **Component index (4,017 chars, 14.1%, every prompt).** Only 31 unique component names,
  yet `contributions[].owners` produces 133 owner mentions (1,448 compact chars).
  `acceptsAssignments` equals the `documentation` owners array in 201/201 prompts;
  `refactoring` and `correction` are also full lists. Omitting the three owners lists equal
  to `acceptsAssignments` saves ≈1,006 chars/prompt ≈202k chars (3.5%) with no information
  loss. `summaries` is dead (no component defines `summary`), `otherComponents` is empty in
  all 201, and two entries share the name `integrated` (owners `coordination` and
  `database`, different purposes) with no unique key.
- **Contract references (1,421 chars, 5.0%).** Same 22 lines in every prompt; a compact
  index of a 110,489-byte registry. Not instruction duplication; keep unless a lookup
  mechanism replaces it.
- **Activity grants (1,068 chars, 3.7%).** Exact authority data; not a consolidation
  target. Only ≈83 chars/prompt repeat a command across `commands`/`optionalChecks`/
  `checkScopes`/`diagnostics`.
- **Director guidance (10,376 chars, 37 targets).** 89.4% (9,282 chars) is the target
  array: 32 research + 5 reviewer assessments, average 251 chars each. `purpose` 4,067;
  `archive` 697 (derivable `.arc/research/<component>`); `arguments` 1,031 (duplicates
  adjacent fields). Fixed guidance is 1,094 chars. Planner/planning has one target (1,042).
- **Planner/planning duplication.** Role 5,055 chars vs activity instructions 1,793 chars;
  75.2% strong restatement. Total budget impact is one prompt, but it is the clearest case
  of one layer paraphrasing another in full.
- **Standard attachment consistency.** 90 prompts have TS+protocol+investigation; 77 have
  protocol+investigation without TS; 34 have investigation only. The protocol says "Follow
  the TypeScript standard" in 167 prompts, but the standard is attached to only 90;
  Planner/Project Implementation/Review (4 prompts) restate TS rules without the standard.
  `arc-research archive` is "when granted" (protocol:139) but granted in only 54 prompts and
  never in the 32 Research prompts that produce reports.

### 4.3 Capability-scope mismatch

| Command | Mentioned in prompts | Granted | Mentioned but not granted | Activities missing it |
|---|---:|---:|---:|---|
| `arc-edit` | 167 | 96 | 71 | research 32, review 32, planning 2, council 5 |
| `arc-expect` | 167 | 32 | 135 | documentation 32, implementation 32, research 32, review 32, planning 2, council 5 |
| `arc-supplier` | 167 | 128 | 39 | research 32, planning 2, council 5 |
| `arc-research archive` | 167 | 54 | 113 | research 32, review 32, documentation/implementation/testing 14 each, planning 2, council 5 |
| `arc-escalate` | 0 literal (protocol says "Escalate") | 128 | prose ungranted in 39 | research 32, planning 2, council 5 |
| `arc-research request` | 137 | 137 | 0 | aligned |
| `arc-question` | 0 (tool def) | 137 | 0 | aligned |

These are conditioned in places ("For authorized writes...", "when granted", "Empty
grants confer no authority"), so most are scope tensions rather than false statements. The
32 Research prompts are the strongest case: they receive the full 11.2k protocol while
granted no write/route tools.

## 5. Contradictions and retired mechanisms

### 5.1 Highest-severity conflict: council prompts receive the research-report schema

The five final-review activities (`reviewer/security`, `performance`, `code-quality`,
`test-coverage`, `extensibility`) are the project council (`.arc/architecture/project.yaml:27-32`).
At inspection and activation they receive an output schema requiring
`kind: "research-report"` and the fields `summary`, `findings`, `sources`, `applicability`,
`unresolved`, `reusable` — while the independent review expects a `Verdict`
(`kind: accepted | rejected`, `candidate`, `criteria`/`findings`, ...) and
`validateCitations`/`validateVerdict` reject any other kind
(`packages/reviewer/src/index.ts:252-269`, `packages/verification/src/index.ts:70-92`).

Evidence chain:

- `packages/architecture/src/request.ts:38-45` sets `report: Boolean(lookup(component.id, name))`
  for **any** requested activity, and `modelOptions` (`request.ts:79-95`) sets
  `outputSchema = report ? reportSchema(lifecycle) : undefined` when no caller schema is
  supplied.
- `.arc/architecture/components/reviewer.yaml:38` now lists all five council activities in
  `activityFlow.requested` (before `92fe9377e` it was `[research]`; `assessment` was not
  requested). `92fe9377e` replaced `assessment` with these five activities.
- Verification invokes `assess()` for each council member
  (`packages/verification/src/council.ts:82-91`) with a verdict-shaped assignment
  (`packages/reviewer/src/index.ts:43-70,205-250`) and no `responseSchema` override.
- The Reviewer role itself says: "Return the exact independent verdict schema supplied by
  Verification... Output one valid JSON object without extra fences"
  (`.arc/architecture/roles/reviewer.yaml:32`), confirming the intended response shape is
  the Verdict, not a research report.
- At activation, `view.request.options.outputSchema` is written to the provider
  (`packages/execution/src/activation.ts:268-269`) and passed to `turn/start`
  (`packages/execution/src/app-server-harness.ts:311`; `--output-schema` in
  `packages/execution/src/codex.ts:73`).
- Direct check: `inspect reviewer security --json` shows
  `options.outputSchema.properties.kind.enum = ["research-report"]`; a direct
  `Agent.inspectActivity` call with a verdict-shaped assignment still yields the same
  schema while the prompt contains `accepted`/`rejected` templates.

This is a **confirmed contradiction** and likely a defect introduced when the five council
activities were added to `requested`. It affects the independent review gate (5 prompts)
and means a schema-compliant model reply would be rejected as an unsupported verdict. It
needs an Architecture/Reviewer/Verification decision: separate report-request output from
assessment-verdict output (or stop exposing council activities as `arc-research request`
report targets), and add a regression test using the real catalog (current council
fixtures still use `reviewer/assessment`).

### 5.2 What is actually retired

Commit `91e577998` (#842/#854, 2026-12-20) replaced agent operations with scoped Bash and
SQL. It deleted the 25 `.arc/architecture/operations/*.yaml` specifications and
`packages/architecture/src/operation.ts`; `.arc/architecture/operations/` is absent.
Current schema rejects `operationParameters` and `operationCategories`
(`packages/architecture/src/catalog-schema.ts:124-131,260-262`), and the authority loader
rejects a legacy operations directory (`packages/architecture/src/authority.ts:438-440`).
Current grants are shell command prefixes/groups, Data relations, services and verification
commands (`packages/architecture/src/activity-request.ts:9-31`; Shell/Data contracts).
Reusable scripts live in `.arc/architecture/scripts` (`arc-compare`, `arc-survey`).

**Names that survive (do not misclassify):** `read-file`, `checked-edit`,
`project-history` and `Step` are still current internal names (`packages/coordination/src/architect-scorecard.ts:131`,
`packages/execution/src/steward.ts:265,341`, `packages/coordination/src/postgres/project-history.ts:179`);
`owner-format`/`owner-lint`/`owner-tests` hits are mostly current applicability labels;
Planner citations still use `{ operation: "<check operation ID>" }`
(`packages/planner/src/proposal.ts:24`); MCP is current (three tools); `workday` is
deferred, not a retired-code leak. `docs/interface/registry.yaml` operation/MCP hits are
historical provenance only. `docs/review*.md` are historical reviews, not linked guidance.

### 5.3 Retired wording in rendered prompts

Strong retired wording appears in **131 of 201 prompts**.

| ID | Source (path:line) | Wording | Affected prompts | Why retired / contradictory | Current replacement |
|---|---|---|---:|---|---|
| R1 | `.arc/architecture/roles/systems-engineer.yaml:15` | "the selected activity grants operations rather than arbitrary shell" | 32 Implementation | Contradicts current grant (`bash` 5.2.15 + Shell Bash composition, `packages/shell/contract.md:11-17`) | "grants shell commands and Data relations"; keep checked-edit authority |
| R2 | `.arc/architecture/roles/systems-engineer.yaml:25` | "Typed operation parameters expand as data into argv, not a shell language"; "missing handler" | 32 Implementation | Retired operation-parameter model; contradicts Bash/Shell model | Describe current environment/command resolution and executable availability |
| R3 | `.arc/architecture/roles/systems-engineer.yaml:13,19,27` | "selected operations"; "mapped edits"; "No owner suite makes only that operation inapplicable" | 32 Implementation | Legacy operation vocabulary | Reword to grants/checked edits/commands/checks |
| R4 | `.arc/architecture/roles/designer.yaml:41,43` | "the operation's selected working directory"; "Test current operation selection and parameters... invalid overrides... Do not use a shell" | 32 Testing | Operation-selection/parameter API retired; "Do not use a shell" conflicts with Bash grant. Owner/level/tag selectors and invalid override diagnostics still exist (`packages/foundation/src/test-selection.ts`), so the obligation survives but the API wording does not | Rewrite against current `npm test` selectors; scope the shell prohibition or drop it |
| R5 | `.arc/architecture/roles/technical-writer.yaml:22,24`; `.arc/architecture/roles/self-reviewer.yaml:20,26` | "selected operations", "mapped transform", "raw shell command", "unmapped capability", "mapped inquiry and routing operations", "existing operations" | 32 Documentation; 32 Review | Legacy operation vocabulary; "raw shell" must be scoped to maintained edits, not ambient Bash | Reword to current grants/checked edits/mapped commands |
| R6 | `.arc/architecture/roles/planner.yaml:27,29`; `.arc/architecture/components/planner.yaml:155` | "Use only the actual mapped operations"; "use request-research"; "checked-edit" | 1 (`planner/planning`) | `request-research` is a deleted operation ID; the same prompt's guidance and grants expose `arc-research request` | Use `arc-research request`; current grant wording |
| R7 | `.arc/architecture/roles/director.yaml:14,40`; `.arc/architecture/roles/self-reviewer.yaml:26` | "consumer's mapped operations"; "mapped inbox tool"; "mapped inquiry" | 1 Director; 32 Review | Operation-binding terminology | "captured capabilities/grants" |
| R8 | `.arc/research/execution/00ffe9d0…md:3` (question list; also `:15,55` old operation mentions) and `a3ef7f6d…md:16-18,40,74` via Research inbox | "Current mapped operations are read-file, list-files, checked-edit… no mapped arbitrary shell or native/provider observation operation" | 5 Execution prompts | Reports consulted 2026-11-24 predate the Bash/SQL migration; question/summary contradicts today's Bash+`arc-sql` grants | Preserve as historical evidence; supersede or annotate (P2) |
| R9 | `.arc/architecture/roles/researcher.yaml:17` | "through an operation the activity does not actually expose" | 32 Research | Ambiguous legacy word; current Research grants include no question/research tool | "through a command the activity does not expose" (low priority) |
| R10 | `.arc/architecture/components/agent.yaml:76` | "Follow an option and a refused operation from the catalog to the active turn." | 1 (`agent/documentation`) | Ambiguous old catalog wording; operation catalog retired | Reword to current grants/tools (low priority) |

`docs/research` reports and original evidence must be preserved; R8 is a handling decision,
not an instruction edit.

### 5.4 Further contradictions and tensions

| ID | Conflict / tension | Evidence | Affected prompts | Classification |
|---|---|---|---:|---|
| C0 | Council prompts require a `research-report` output schema but independent review validates an `accepted`/`rejected` verdict | 5.1; `reviewer.yaml:38`; `request.ts:39-40,79-95`; `verification/src/council.ts:82-91`; `reviewer/src/index.ts:205-269`; `verification/src/index.ts:70-92` | 5 council | **Confirmed contradiction (likely defect)** |
| C1 | "localWork: Correct local defects in this assignment" while the role is read-only | `activity-guidance.ts:20` vs `director.yaml:38`, `researcher.yaml:17`, `reflector.yaml:5`, `reviewer.yaml:30`, `self-reviewer.yaml:26` | 105 no-`arc-edit` prompts; 102 with explicit read-only role text | **Confirmed contradiction** (mitigated by grants) |
| C2 | Protocol tells Implementation to record `arc-expect` before editing; Implementation has no `arc-expect` grant and `systems-engineer.yaml:11` says "Return missing predictions to Testing" | protocol:75-76; `systems-engineer.yaml:11`; grant table A7 | 32 Implementation; 135 protocol prompts mention `arc-expect` without grant | **Literal conflict / scoping defect** |
| C3 | Role says "grants operations rather than arbitrary shell"; grant includes Bash | R1; `shell/contract.md:11-17`; A7 | 32 Implementation | **Confirmed contradiction** |
| C4 | Role says typed operation parameters are "not a shell language"; current model is a Bash shell | R2; Shell contract | 32 Implementation | **Confirmed contradiction** |
| C5 | Retained research report says "no mapped arbitrary shell"; Bash granted | R8; A7 | 5 Execution | **Confirmed contradiction / historical evidence** |
| C6 | Protocol says "Follow the TypeScript standard" but standard attached to only 90/167 protocol prompts | protocol:23-24; attachment combos | 77 protocol prompts without TS standard | **Tension (dangling reference)** |
| C7 | Human-facing "Markdown" rule vs "Return one valid JSON object... without surrounding commentary" | `request.ts:160-164`; protocol:173-176; `reviewer.yaml:32` | 167 protocol prompts; 5 council with both | **Tension**; clarify Markdown belongs inside schema fields |
| C8 | Generic standards describe commands/writes the receiving activity cannot use | Section 4.3; `arc-edit` in 71 no-edit prompts, `arc-supplier`/escalation in 39 | 71/39/135 | **Scope tension**, mitigated by grant wording |
| C9 | Reviewer assessments advertised as research-report targets with assessment-shaped output | `activity-guidance.ts:52`; `reviewer.yaml:38`; `project.yaml:27-32`; 5.1 | Director planning (5/37 targets); 9 Reviewer-component prompts (6 targets) | **Tension/product ambiguity**; related to C0 |
| C10 | `inspect reviewer assessment` in locked CLI contract and README; catalog has no `assessment` | `apps/cli/contract.md:45,202`; `apps/cli/README.md:24-25,43-44`; `packages/agent/contract.md:86-87` | docs/contracts only; command fails | **Confirmed docs/contract contradiction** |
| C11 | Two Component-index contributions named `integrated` (coordination, database) with different owners/purposes | component index; `coordination.yaml:49`; `database.yaml:43` | 201 | **Ambiguity**; needs unique key or owner-qualified name |
| C12 | Roles mix "Step" and "activity" for the same unit; code uses `milestone.steps` | 97 prompts with `Step`; `packages/execution/src/steward.ts:341` | 97 | **Terminology inconsistency**, not retired |
| C13 | Architect role says "Edit Architecture-owned guides only" while Architect grants have no `arc-edit`; proposals are JSON | `architect.yaml:8`; `architecture.yaml` updating instructions | 2 Architect prompts | **Minor wording tension** |

### 5.5 Retired/stale references in docs and contracts

Owners: Architecture, CLI-app, Execution, Verification, Foundation, Project. Details and
line-level quotes are in `.audit-work/retired-refs.md`; the main items:

- **Locked contract error (architect approval):** `apps/cli/contract.md:44-46,202` (GW-24)
  and `apps/cli/README.md:24-25,43-44` teach `arcnexus inspect reviewer assessment`; it
  exits `Unknown activity: reviewer/assessment`. `packages/agent/contract.md:86-87`
  (proposed) also says `reviewer/assessment`. `inspect director planning` and
  `inspect reviewer security` work.
- **Retired guides still linked from current docs (Architecture/Execution):**
  `packages/execution/docs/mcp-operations.md` ("operation IDs... mapped local MCP tools;
  native shell... unavailable (EX-16)"; "mapped `read-file` tool"), linked from
  `packages/execution/README.md:32` and `apps/cli/README.md:74`;
  `packages/architecture/docs/operations.md` (entire decomposition/parameter model), linked
  from `packages/architecture/README.md:50-53`, `packages/execution/docs/architecture-adoption.md:121`
  and `docs/plans/efficiency-foundation.md:533`;
  `packages/architecture/docs/prompt-practices.md:132-136` still teaches operation
  bindings and mapped operations.
- **Current docs/READMEs with stale passages:** `docs/dev.md:61-67`; `docs/foundation/quality.md:83,108,116,164`;
  `apps/cli/README.md:67-75,97,329`; `packages/execution/README.md:53-55`;
  `packages/verification/README.md:25,68,193`; `packages/architecture/README.md:50-52,58-63,242,251-257`;
  `apps/host/README.md:98,108,130-135`; `packages/foundation/docs/owner-quality.md:23`;
  `packages/execution/docs/inspection-parity.md:33-37`; `docs/release/verification.md:36`.
- **Historical plans linked as current:** `docs/dev.md:3-7` → `docs/plans/efficiency-foundation.md`
  (2026-11-20 snapshot); `docs/plans/self-development-mvp.md:2` → `docs/plans/recovery.md`
  (stale "29/30 specifications"; current 32 components).
- **Runtime/test residue of `reviewer/assessment`:** fixtures/tests
  (`packages/execution/tests/integration/research-inbox.test.ts:205`,
  `packages/execution/tests/fixtures/refinement-capture.ts:8`,
  `packages/reviewer/tests/integration/binding-fixture.ts:95`) and code paths
  (`packages/coordination/src/execution-verification.ts:167`,
  `packages/ui/src/content/response-activity-icon.ts:16`,
  `apps/web/src/platform/run-observation.ts:67`). Needs owner verification of whether
  these paths are reachable/broken after the rename.
- **Not stale:** `task run`/`task plan`/`architecture update`/`refine` are current; MCP is
  current; checked edits are current; `read-file`/`checked-edit`/`project-history`/`Step`
  survive internally; planner citation `{operation}` is current API; `workday` is deferred.

## 6. Documentation drift reconciliation

Detailed evidence is in `.audit-work/doc-drift.md`. Focal drift: [dev.md](../dev.md) and
[efficiency-foundation.md](efficiency-foundation.md), both Project-owned.

### 6.1 `docs/dev.md`

| ID | Lines | Drift | Proposed correction |
|---|---|---|---|
| D1 | 3-7 | Calls the efficiency checklist "current" and describes an "operation rewrite"; plan is a 2026-11-20 snapshot (`0ea0b179`); staging is `92fe9377e` after #686/#854/#849/#862 and 0.4.0 | Mark the checklist as the 2026-11-20 baseline (or move to historical plans); point to current catalog/contracts plus [recovery](recovery.md)/[architect-performance](architect-performance.md); keep live acceptance outstanding |
| D2 | 10-11 | "contracts... record the tests that establish it" | Contracts list scenarios rather than test paths (one exception: `packages/ui/contract.md:49` links the web browser suite); scenario IDs anchor acceptance (`docs/interface/README.md:8-10`); tests are co-located. Reword |
| D3 | 41 | `arcnexus architecture update [<feedback>]` | Current CLI supports `[--activity <selection>] ["<feedback>"]` (`apps/cli/src/index.ts:176-189`; `project.yaml:33-39`). Add the optional form |
| D4 | 61-67 | "inspect exposes... captured operation IDs and tool descriptions... operation-authority obligations... empty operations list" | Operations deleted; `inspect` shows resolved shell commands/groups, Data relations, services, verification commands and `shell`/`data`/`service` tools; Architecture contract heading is generic `## Obligations` (`:5`). Replace paragraph; keep parity/empty-grants/web-access principles; link `#obligations` |
| D5 | 56-59 | "single trusted CLI composition for the first build... deferred" | 7 app components exist; `compose.yaml` defines web/postgres/api/mcp; `project.yaml:10` still `cli-app`. **Owner/architect confirmation**; clarify "initial implementation" or leave if closed stage |

**Keep:** `dev.md:46-47` target-capability language is consistent with the proposed command
lifecycle and 0/3; `dev.md:25-54` ownership/contract links are current.

### 6.2 `docs/plans/efficiency-foundation.md`

| ID | Lines | Drift | Proposed correction |
|---|---|---|---|
| E1 | 11, 24-32 | "Updated 2026-11-20 against staging `0ea0b179`"; "Latest completed delivery: #683"; "No #668 delivery PR exists" | #686 (`8040806b3`) is the #668 delivery PR in staging; #854/#849/0.4.0/#862 followed. Add historical-snapshot banner; state current HEAD/deliveries; keep 0/3 |
| E2 | 18-20, 36-41 | "18 purposes, 94 model activities... ten roles" | Current: 32 components (24 plugin, 7 app, 1 project), 202 activities (201 model + 1 host), 11 roles. Mark snapshot or update counts |
| E3 | 19, 206-207, 228-230, 251-263, 277-285, 291-297, 388-397 | typed operation overrides/parameters; "Do not introduce a shell..."; "draft #673" | Operation model retired; schema rejects parameters/categories; #673 merged `ffed7c41`. Mark Section C and operation bullets superseded by Issue 842; keep verification-declaration idea in shell terms; correct "draft #673" |
| E4 | 78-83 | #634 "operation category check" | `operationCategories` forbidden; only shell verification applicability remains. Mark historical / describe current applicability validation |
| E5 | 533-534 | link to `packages/architecture/docs/operations.md` | Target documents retired model. Replace with current Shell/Data/contract/scripts references; mark `operations.md` historical |
| E6 | 19, 246-247 | "merge/provenance, runtime-adoption... remain open" | Mechanisms contracted/implemented; qualified same-run live adoption unproven. Separate implemented vs unproven |
| E7 | 21 | "Full round/phase analysis, verified monetary pricing... remain open" | Execution economics (#849) implements phase/timing/supplier/check analysis; pricing absent; 0/3 open. Acknowledge economics; keep pricing/live consumption open |
| E8 | 415-418 | "local MCP requests, operation starts/ends" | Current MCP tools are shell/Data/service; operation start/end declarations gone. Update current-status wording |

**Keep:** historic frames, run/recovery evidence, single-request-string statement; verified
monetary pricing and 0/3 remain open. Do not rewrite historical failed observations.

**Secondary:** `docs/plans/recovery.md` operation wording and 29/30-spec counts; its phase 3
("Simplify") already asks to audit specifications and consolidate roles/standards — a
natural owner path. `docs/plans/self-development-mvp.md:2` links recovery; verify status.
`packages/architecture/docs/operations.md`/`prompt-practices.md` and the READMEs/contracts in
5.5 need owner follow-up.

## 7. What is repeated by design vs avoidable (reading guide)

- **Keep** (data/navigation, not restatement): Contract references (compact index of a
  110k registry), Activity grants (authority data), Component-index contribution purposes
  (only place non-director prompts learn families), and role-specific method paragraphs.
- **Avoidable restatement:** role paragraphs that re-state protocol/TS obligations (≈401k);
  guidance fixed strings that restate protocol/investigation (≈168k); Component-index owner
  lists equal to `acceptsAssignments` (≈202k); Planner role↔activity paraphrase; Director
  target metadata that duplicates adjacent fields/derivable archives.
- **Scope fixes (quality, not raw bytes):** `localWork` for read-only roles; `arc-expect`
  ownership; protocol sections gated by grant; dangling TypeScript-standard reference;
  response-format reconciliation; council output-schema conflict; assessment-target
  semantics; standard-attachment consistency (§4.3, §5.4).

## 8. Consolidation / removal proposals

All proposals are **proposals only**; no consolidation has been started.

| ID | Proposal | Evidence from rendered prompts | Owner | Approval |
|---|---|---|---|---|
| **P0** | Resolve the council response-schema conflict (5.1): separate report-request output from assessment-verdict output, or stop exposing council activities as `arc-research request` targets; add a real-catalog regression test. | 5 council prompts get `research-report` schema while assignment/validator require `accepted`/`rejected`; `reviewer.yaml:38`; `request.ts:39-40,79-95` | Architecture/Reviewer/Verification | **Architect/owner decision**; likely defect repair after confirmation (affects independent review gate) |
| **P1** | Rewrite retired operation-model wording in shared roles and Planner (R1–R7, R9–R10): systems-engineer, designer, technical-writer, self-reviewer, director, planner, researcher; `request-research` → `arc-research request`. Preserve current obligations (checked edits via `arc-edit`, test-selector validation, delegation/escalation). | 131/201 prompts carry strong old operation wording; R1/R2/R4 contradict Bash/Shell; R6 names a nonexistent command | Architecture (`.arc/architecture/roles`, `components/planner.yaml`, `agent.yaml`) | **Architect approval** (captured instructions/guide change) |
| **P2** | Decide handling of the two retained Execution research reports (R8). Preserve as historical evidence; supersede via normal research/archive or annotate pre-redesign reports in the inbox rather than rewriting evidence. | 5 Execution prompts carry a 9,164-char inbox (vs 93 empty); execution avg 35,873; report text contradicts Bash grants | Architecture/Execution | **Architect approval** (retained evidence and prompt content) |
| **P3** | Reconcile `reviewer/assessment`: amend the locked CLI contract (GW-24/example) and proposed Agent contract to the five council activities, or decide on a compatibility alias; fix CLI README; verify/clean runtime and test residues. | `inspect reviewer assessment` fails; #862 replaced assessment; council list at `project.yaml:27-32`; 5.5 codes | CLI-app, Agent, Architecture, registry | **Architect approval** for locked `apps/cli/contract.md` + registry; Agent contract via Architecture; README ordinary |
| **P4** | Apply Section 6 doc-drift corrections to `docs/dev.md` and `docs/plans/efficiency-foundation.md`; label the plan historical; update counts/links; preserve 0/3 and pricing as open; update `recovery.md` counts/wording. | Section 6; `0ea0b179` snapshot vs `92fe9377e`; 18/94 vs 32/202; operation references | Project (`docs/dev.md`, `docs/plans`) | **Architect approval** for guidance/plan status changes |
| **P5** | De-duplicate role↔standard obligations: keep role-specific method; remove paragraphs that only restate protocol/TS obligations, or move the shared rule to one home and reference it. | 401k chars (7.0%); 160 core prompts + 5 council + director/planner; planner 75.2%, self-reviewer 64.5%, systems-engineer 54.2%, designer 33.7% | Architecture + role owners | **Architect approval** (instruction redesign) |
| **P6** | Scope-gate generic standards by actor/grant, or split the protocol into role/capability sections. At minimum: make `arc-expect` explicitly Testing-owned/"when granted"; add "when granted" to supplier/escalation/checked-edit routing; align Research/Reflection standard sets; fix the dangling TS-standard reference. | Protocol 11,219 chars on 167 prompts; 71 no-edit prompts carry `arc-edit` procedure; 135 lack `arc-expect`; 77 lack TS standard; 32 Research receive full protocol with read-only grants | Architecture | **Architect approval** (standard content/attachment semantics); builder filtering technical if information-preserving |
| **P7** | De-duplicate guidance fixed strings and make `localWork` actor-appropriate (or drop it): escalation, delegation, research instructions, diagnostics/mixed-evidence/discovery hints restate protocol/investigation; keep tool IDs/arguments; one authoritative home per rule. | Named repeating blocks ≈176k chars; avoidable restatement lower bound ≈168k (2.9% of all prompt chars); `localWork` in 201 prompts incl. 105 read-only; C1; estimates: escalation 21,888 + delegation 34,176 + research 23,153 + diagnostics 32,512 + mixed evidence 31,356 + discovery 24,723 + localWork 8,241 | Architecture | **Architect approval** for prose/tool-guidance changes; pure hint filtering technical |
| **P8** | Component-index structural compaction: default `owners` to `acceptsAssignments` and list only non-default subsets; omit empty `otherComponents`; fix duplicate `integrated` key; consider whether all prompts need contribution purposes. | Index 4,017 chars/14.1%; 133 owner mentions for 31 names; three full lists ≈1,006 chars/prompt ≈202k (3.5%); dead `summaries`; C11 | Architecture | **Technical if information-preserving** (verify request.input/tests); **architect** if information removed |
| **P9** | Consolidate planning prompts: make Planner activity instructions a mode-specific addendum rather than a role paraphrase; consolidate Director contribution/supplier/repair semantics across role/plan-template/direction activity/index purposes; compact or index Director's 37 targets. | Planner role 5,055 vs activity 1,793 (75.2% restatement); Director guidance 10,376 (targets 9,282; `purpose` 4,067, derivable `archive`/`arguments`); Director prompt 53,185 | Architecture/Direction/Planner | **Architect approval** (instruction/role/plan-template/target semantics) |
| **P10** | Standard/reference cleanup and guard: retire/mark historical `operations.md`, `prompt-practices.md`, `mcp-operations.md`, stale READMEs/guids (5.5); correct `project.yaml`/docs references; add a lightweight retired-vocabulary check if approved. Do not add a new mechanism without approval. | R9/R10, D-R items; current links from READMEs/contracts; rendered-prompt contradictions | Architecture, Execution, Verification, Foundation, CLI, Project | Owner repairs for factual docs; **architect approval** for Architecture authoring guidance and locked contracts |
| **P11** | Decide a canonical model-facing term for a milestone activity/step and align roles (97 prompts use `Step`). | C12; `designer.yaml:49`, `systems-engineer.yaml:19`, `self-reviewer.yaml:20`, `director.yaml:11`; `milestone.steps` | Architecture | Architecture approval; low priority |
| **P12** | Make scripting guidance discoverable without inflating every prompt: decide whether `scripting.md` (9,219 chars, attached 0, referenced by investigation) gets a short pointer/excerpt or stays on-demand; do not attach it to all 201. | `investigation.md:13-14` references it in all 201; attached 0; review.5 found 0 `arc-sql`/temp-script usage; `arc-compare`/`arc-survey` granted only to 2 Architect activities | Architecture/Review | **Architect approval** if instructions change; measure first |

**Suggested order if approved:** P0 (defect/conflict), P3 + P4 + P1 (stale correctness),
P2 (evidence handling), P10 (guides/guards), then P5/P6/P7/P8/P9/P12 with before/after
prompt measurement and a qualification run. P5/P6 offer the largest size reduction; they
should be evaluated separately from the low-risk corrections.

## 9. Ownership, limits and open questions

- **Ownership:** Project owns `docs/dev.md`/`docs/plans/`; Architecture owns `.arc/architecture`,
  `packages/architecture`, `docs/interface`, root README; CLI-app owns `apps/cli` (locked
  gateway contract); Execution owns `packages/execution`; Verification owns
  `packages/verification`; Foundation owns `docs/foundation`; Release owns `docs/release`.
- **Approval:** Under the project decision policy, local exploration may prepare changes on
  an issue branch; automatic adoption applies only within documented local/isolation scope.
  Locked contract changes require exact architect approval and host application. **This
  audit requests decisions, not application.**
- **Limits:** measured the inspect envelope only. Runtime task inputs, added
  investigation/lifecycle context and activation-time response schemas are additional.
  `delivery/release` is host-only and could not be rendered through `arcnexus inspect`.
  Some live prompt extras are added at activation and are not in inspect renders (e.g.
  Planner/Director assignment text); a live capture would be needed to audit those.
  No inference or behavioral experiment was run; whether a smaller/scoped prompt improves
  outcomes needs qualification with repeated observations.
- **Open:** three-round live qualification remains 0/3 in repository evidence; verified
  monetary pricing absent; whether `docs/dev.md:56-59` is intentional first-build scope or
  stale; whether `assessment` should be a compatibility alias or fully retired; whether
  council assessments should be requestable research-report targets; whether the
  `integrated` contribution name should be component-qualified.
- **Keep as audit scratch, not authority:** `.audit-work/` memos and renders.

## Appendix A — Measurement tables

Tables A1 and A2 are in Section 3. A3–A7 and the full per-activity table follow.

### Table A3 — Size by activity name

| Activity | Model activities | Avg chars | Min | Max | Avg words |
|---|---:|---:|---:|---:|---:|
| documentation | 32 | 28,624 | 27,806 | 37,322 | 3,207 |
| implementation | 32 | 33,746 | 30,639 | 42,762 | 3,874 |
| reflection | 32 | 13,156 | 12,890 | 15,256 | 1,211 |
| research | 32 | 26,582 | 25,901 | 35,251 | 2,997 |
| review | 32 | 31,832 | 28,598 | 40,742 | 3,635 |
| testing | 32 | 37,293 | 34,095 | 46,106 | 4,390 |
| planning | 2 | 41,092 | 28,999 | 53,185 | 4,435 |
| code-quality | 1 | 28,356 | 28,356 | 28,356 | 3,165 |
| extensibility | 1 | 28,375 | 28,375 | 28,375 | 3,169 |
| performance | 1 | 28,341 | 28,341 | 28,341 | 3,168 |
| refining | 1 | 18,027 | 18,027 | 18,027 | 1,778 |
| security | 1 | 28,334 | 28,334 | 28,334 | 3,168 |
| test-coverage | 1 | 28,381 | 28,381 | 28,381 | 3,170 |
| updating | 1 | 20,098 | 20,098 | 20,098 | 2,051 |

### Table A4 — Prompt size by component

| Component | Kind | Model activities | Roles | Avg chars | Min | Max |
|---|---|---:|---|---:|---:|---:|
| agent | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,293 | 13,080 | 36,997 |
| api-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,208 | 13,008 | 36,909 |
| architecture | plugin | 8 | architect, designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 27,044 | 15,256 | 38,356 |
| capacity | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,228 | 13,069 | 36,906 |
| catalog | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,216 | 13,055 | 36,900 |
| cli-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,188 | 13,005 | 36,914 |
| collaboration | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,243 | 13,033 | 36,977 |
| commands | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,199 | 13,018 | 36,931 |
| coordination | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 29,074 | 13,340 | 39,580 |
| data | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,183 | 13,094 | 36,853 |
| database | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,760 | 13,237 | 38,342 |
| db-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,273 | 13,068 | 36,978 |
| delivery | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,324 | 13,062 | 37,055 |
| direction | plugin | 7 | designer, director, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 32,410 | 13,079 | 53,185 |
| execution | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 35,873 | 13,053 | 46,106 |
| foundation | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,254 | 12,991 | 37,041 |
| host-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,380 | 13,043 | 37,122 |
| launcher-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,284 | 13,006 | 37,018 |
| manager | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,190 | 13,031 | 36,865 |
| mcp-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,206 | 13,051 | 36,877 |
| planner | plugin | 7 | designer, planner, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 27,240 | 13,250 | 34,145 |
| platform | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,315 | 13,058 | 37,050 |
| project | project | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 26,828 | 13,034 | 34,095 |
| release | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,283 | 13,088 | 36,999 |
| reviewer | plugin | 11 | designer, reflector, researcher, reviewer, self-reviewer, systems-engineer, technical-writer | 28,640 | 13,737 | 37,730 |
| service | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 27,905 | 12,890 | 36,546 |
| shell | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 27,907 | 12,900 | 36,531 |
| team | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,076 | 12,982 | 36,733 |
| ui | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,275 | 13,182 | 36,922 |
| verification | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,233 | 13,013 | 36,952 |
| web-app | app | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 28,320 | 13,134 | 37,015 |
| workflow | plugin | 6 | designer, reflector, researcher, self-reviewer, systems-engineer, technical-writer | 29,262 | 13,153 | 38,143 |

### Table A6 — Standards attachment and unique authored content

| Measure | Value |
|---|---:|
| Rendered model activities | 201 |
| Distinct role texts rendered | 10 (from 11 role files; release-engineer is host-only) |
| Distinct standards combinations rendered | 3 |
| Distinct Activity-section bodies | 201 |
| Total prompt chars (all 201) | 5,741,594 |
| Total prompt words (all 201) | 646,590 |
| Activity-section body chars (excluding source header) | 158,094 |
| Standards chars as share of all prompts | 42.9% |
| Authored `instructions` on rendered model activities | 171 non-empty, 30 empty (Reflections); 170 distinct; avg 235 chars, max 2,928 |


### Table A7 — Command grants across the 201 prompts

| Command / script | Activities granted (of 201) |
|---|---:|
| `bash` | 201 |
| `arc-sql` | 201 |
| `arc-edit` | 96 |
| `arc-expect` | 32 |
| `arc-question` | 137 |
| `arc-escalate` | 128 |
| `arc-supplier` | 128 |
| `arc-research request` | 137 |
| `arc-research archive` | 54 |
| `npm run build` | 128 |
| `npm test` | 124 |
| `npm run probe` | 128 |
| `arc-compare` | 2 |
| `arc-survey` | 2 |
| `git log` | 5 |
| `git diff` | 96 |

The 35 ordinary utilities (pwd, sed, head, jq, grep, rg, etc.), `bash` 5.2.15 and `arc-sql` are granted to all 201 model activities. Full per-activity grant JSON is in each rendered prompt’s `Activity grants` section.

### Table A5 — Per-activity measurement (all 201 model activities)

| Component / activity | Type | Actor | Role | Chars | Words | Std % | Role % | Act % | Guid % | Scaff % | Supp % |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| agent/documentation | component-steward | steward | technical-writer | 28,207 | 3,181 | 46 | 17 | 2 | 7 | 27 | 0 |
| agent/implementation | component-steward | steward | systems-engineer | 33,537 | 3,875 | 47 | 21 | 2 | 6 | 23 | 0 |
| agent/reflection | component-steward | steward | reflector | 13,080 | 1,205 | 11 | 28 | 5 | 3 | 53 | 0 |
| agent/research | component-steward | steward | researcher | 26,335 | 2,982 | 49 | 19 | 4 | 2 | 26 | 0 |
| agent/review | component-steward | steward | self-reviewer | 31,600 | 3,634 | 50 | 17 | 2 | 6 | 24 | 0 |
| agent/testing | component-steward | steward | designer | 36,997 | 4,376 | 43 | 28 | 2 | 5 | 21 | 0 |
| api-app/documentation | component-steward | steward | technical-writer | 28,152 | 3,160 | 46 | 17 | 2 | 7 | 28 | 0 |
| api-app/implementation | component-steward | steward | systems-engineer | 33,431 | 3,849 | 47 | 21 | 2 | 6 | 23 | 0 |
| api-app/reflection | component-steward | steward | reflector | 13,008 | 1,191 | 11 | 28 | 4 | 3 | 53 | 0 |
| api-app/research | component-steward | steward | researcher | 26,181 | 2,957 | 49 | 19 | 3 | 2 | 26 | 0 |
| api-app/review | component-steward | steward | self-reviewer | 31,568 | 3,612 | 50 | 17 | 2 | 6 | 24 | 0 |
| api-app/testing | component-steward | steward | designer | 36,909 | 4,358 | 43 | 29 | 2 | 5 | 21 | 0 |
| architecture/documentation | component-steward | steward | technical-writer | 29,452 | 3,318 | 44 | 17 | 6 | 6 | 27 | 0 |
| architecture/implementation | component-steward | steward | systems-engineer | 35,007 | 4,043 | 45 | 20 | 6 | 5 | 23 | 0 |
| architecture/refining | component-steward | steward | architect | 18,027 | 1,778 | 8 | 31 | 12 | 8 | 41 | 1 |
| architecture/reflection | component-steward | steward | reflector | 15,256 | 1,467 | 9 | 24 | 17 | 3 | 47 | 0 |
| architecture/research | component-steward | steward | researcher | 27,252 | 3,095 | 47 | 19 | 7 | 2 | 25 | 0 |
| architecture/review | component-steward | steward | self-reviewer | 32,902 | 3,780 | 48 | 16 | 6 | 6 | 23 | 0 |
| architecture/testing | component-steward | steward | designer | 38,356 | 4,535 | 41 | 27 | 5 | 5 | 21 | 0 |
| architecture/updating | component-steward | steward | architect | 20,098 | 2,051 | 7 | 28 | 21 | 7 | 37 | 1 |
| capacity/documentation | component-steward | steward | technical-writer | 28,175 | 3,161 | 46 | 17 | 3 | 7 | 27 | 0 |
| capacity/implementation | component-steward | steward | systems-engineer | 33,429 | 3,844 | 47 | 21 | 2 | 6 | 23 | 0 |
| capacity/reflection | component-steward | steward | reflector | 13,069 | 1,200 | 11 | 28 | 5 | 3 | 53 | 0 |
| capacity/research | component-steward | steward | researcher | 26,186 | 2,953 | 49 | 19 | 3 | 2 | 26 | 0 |
| capacity/review | component-steward | steward | self-reviewer | 31,603 | 3,617 | 50 | 17 | 2 | 6 | 24 | 0 |
| capacity/testing | component-steward | steward | designer | 36,906 | 4,352 | 43 | 29 | 2 | 5 | 21 | 0 |
| catalog/documentation | component-steward | steward | technical-writer | 28,137 | 3,153 | 46 | 17 | 2 | 7 | 27 | 0 |
| catalog/implementation | component-steward | steward | systems-engineer | 33,436 | 3,842 | 47 | 21 | 2 | 6 | 23 | 0 |
| catalog/reflection | component-steward | steward | reflector | 13,055 | 1,192 | 11 | 28 | 4 | 3 | 53 | 0 |
| catalog/research | component-steward | steward | researcher | 26,204 | 2,948 | 49 | 19 | 3 | 2 | 26 | 0 |
| catalog/review | component-steward | steward | self-reviewer | 31,562 | 3,605 | 50 | 17 | 2 | 6 | 24 | 0 |
| catalog/testing | component-steward | steward | designer | 36,900 | 4,347 | 43 | 29 | 2 | 5 | 21 | 0 |
| cli-app/documentation | component-steward | steward | technical-writer | 28,138 | 3,162 | 46 | 17 | 2 | 7 | 28 | 0 |
| cli-app/implementation | component-steward | steward | systems-engineer | 33,423 | 3,852 | 47 | 21 | 2 | 6 | 24 | 0 |
| cli-app/reflection | component-steward | steward | reflector | 13,005 | 1,196 | 11 | 28 | 4 | 3 | 53 | 0 |
| cli-app/research | component-steward | steward | researcher | 26,125 | 2,955 | 49 | 19 | 3 | 2 | 26 | 0 |
| cli-app/review | component-steward | steward | self-reviewer | 31,521 | 3,613 | 50 | 17 | 2 | 6 | 24 | 0 |
| cli-app/testing | component-steward | steward | designer | 36,914 | 4,358 | 43 | 29 | 2 | 5 | 21 | 0 |
| collaboration/documentation | component-steward | steward | technical-writer | 28,222 | 3,151 | 46 | 17 | 2 | 6 | 28 | 0 |
| collaboration/implementation | component-steward | steward | systems-engineer | 33,494 | 3,838 | 47 | 21 | 2 | 5 | 24 | 0 |
| collaboration/reflection | component-steward | steward | reflector | 13,033 | 1,195 | 11 | 28 | 4 | 3 | 53 | 0 |
| collaboration/research | component-steward | steward | researcher | 26,142 | 2,950 | 49 | 19 | 3 | 2 | 26 | 0 |
| collaboration/review | component-steward | steward | self-reviewer | 31,589 | 3,607 | 50 | 17 | 2 | 6 | 24 | 0 |
| collaboration/testing | component-steward | steward | designer | 36,977 | 4,346 | 43 | 29 | 2 | 5 | 21 | 0 |
| commands/documentation | component-steward | steward | technical-writer | 28,161 | 3,156 | 46 | 17 | 2 | 7 | 28 | 0 |
| commands/implementation | component-steward | steward | systems-engineer | 33,444 | 3,845 | 47 | 21 | 2 | 6 | 23 | 0 |
| commands/reflection | component-steward | steward | reflector | 13,018 | 1,191 | 11 | 28 | 4 | 3 | 53 | 0 |
| commands/research | component-steward | steward | researcher | 26,119 | 2,949 | 49 | 19 | 3 | 2 | 26 | 0 |
| commands/review | component-steward | steward | self-reviewer | 31,519 | 3,606 | 50 | 17 | 2 | 6 | 24 | 0 |
| commands/testing | component-steward | steward | designer | 36,931 | 4,354 | 43 | 29 | 2 | 5 | 21 | 0 |
| coordination/documentation | component-steward | steward | technical-writer | 28,737 | 3,225 | 45 | 17 | 5 | 6 | 27 | 0 |
| coordination/implementation | component-steward | steward | systems-engineer | 34,156 | 3,925 | 46 | 21 | 5 | 5 | 23 | 0 |
| coordination/reflection | component-steward | steward | reflector | 13,340 | 1,245 | 11 | 27 | 9 | 3 | 49 | 0 |
| coordination/research | component-steward | steward | researcher | 26,486 | 3,003 | 49 | 19 | 5 | 2 | 25 | 0 |
| coordination/review | component-steward | steward | self-reviewer | 32,142 | 3,679 | 49 | 17 | 4 | 6 | 23 | 0 |
| coordination/testing | component-steward | steward | designer | 39,580 | 4,712 | 40 | 27 | 9 | 5 | 20 | 0 |
| data/documentation | component-steward | steward | technical-writer | 28,102 | 3,163 | 46 | 17 | 3 | 7 | 27 | 0 |
| data/implementation | component-steward | steward | systems-engineer | 33,352 | 3,845 | 48 | 21 | 2 | 6 | 23 | 0 |
| data/reflection | component-steward | steward | reflector | 13,094 | 1,203 | 11 | 28 | 5 | 3 | 53 | 0 |
| data/research | component-steward | steward | researcher | 26,196 | 2,955 | 49 | 19 | 3 | 2 | 26 | 0 |
| data/review | component-steward | steward | self-reviewer | 31,502 | 3,614 | 50 | 17 | 2 | 6 | 24 | 0 |
| data/testing | component-steward | steward | designer | 36,853 | 4,354 | 43 | 29 | 2 | 5 | 21 | 0 |
| database/documentation | component-steward | steward | technical-writer | 28,547 | 3,221 | 45 | 17 | 5 | 6 | 26 | 0 |
| database/implementation | component-steward | steward | systems-engineer | 33,942 | 3,924 | 47 | 21 | 5 | 5 | 22 | 0 |
| database/reflection | component-steward | steward | reflector | 13,237 | 1,236 | 11 | 28 | 8 | 3 | 50 | 0 |
| database/research | component-steward | steward | researcher | 26,522 | 3,009 | 48 | 19 | 6 | 2 | 25 | 0 |
| database/review | component-steward | steward | self-reviewer | 31,967 | 3,676 | 50 | 17 | 5 | 6 | 23 | 0 |
| database/testing | component-steward | steward | designer | 38,342 | 4,550 | 41 | 27 | 7 | 5 | 19 | 0 |
| db-app/documentation | component-steward | steward | technical-writer | 28,217 | 3,166 | 46 | 17 | 3 | 7 | 27 | 0 |
| db-app/implementation | component-steward | steward | systems-engineer | 33,494 | 3,854 | 47 | 21 | 2 | 6 | 23 | 0 |
| db-app/reflection | component-steward | steward | reflector | 13,068 | 1,196 | 11 | 28 | 5 | 3 | 53 | 0 |
| db-app/research | component-steward | steward | researcher | 26,213 | 2,956 | 49 | 19 | 3 | 2 | 26 | 0 |
| db-app/review | component-steward | steward | self-reviewer | 31,667 | 3,625 | 50 | 17 | 2 | 6 | 24 | 0 |
| db-app/testing | component-steward | steward | designer | 36,978 | 4,362 | 43 | 29 | 2 | 5 | 21 | 0 |
| delivery/documentation | delivery-component | steward | technical-writer | 28,276 | 3,166 | 45 | 17 | 3 | 7 | 27 | 0 |
| delivery/implementation | delivery-component | steward | systems-engineer | 33,607 | 3,865 | 47 | 21 | 3 | 6 | 23 | 0 |
| delivery/reflection | delivery-component | steward | reflector | 13,062 | 1,197 | 11 | 28 | 5 | 3 | 53 | 0 |
| delivery/research | delivery-component | steward | researcher | 26,257 | 2,961 | 49 | 19 | 3 | 2 | 26 | 0 |
| delivery/review | delivery-component | steward | self-reviewer | 31,685 | 3,626 | 50 | 17 | 2 | 6 | 24 | 0 |
| delivery/testing | delivery-component | steward | designer | 37,055 | 4,369 | 43 | 28 | 2 | 5 | 21 | 0 |
| direction/documentation | component-steward | steward | technical-writer | 29,050 | 3,234 | 44 | 17 | 3 | 6 | 27 | 3 |
| direction/implementation | component-steward | steward | systems-engineer | 34,364 | 3,931 | 46 | 21 | 2 | 5 | 23 | 3 |
| direction/planning | director | director | director | 53,185 | 5,554 | 24 | 16 | 7 | 20 | 14 | 21 |
| direction/reflection | component-steward | steward | reflector | 13,079 | 1,202 | 11 | 28 | 5 | 3 | 53 | 0 |
| direction/research | component-steward | steward | researcher | 26,968 | 3,025 | 48 | 19 | 3 | 2 | 26 | 3 |
| direction/review | component-steward | steward | self-reviewer | 32,427 | 3,692 | 49 | 17 | 2 | 6 | 24 | 3 |
| direction/testing | component-steward | steward | designer | 37,797 | 4,427 | 42 | 28 | 2 | 5 | 21 | 2 |
| execution/documentation | component-steward | steward | technical-writer | 37,322 | 4,068 | 34 | 13 | 2 | 5 | 21 | 25 |
| execution/implementation | component-steward | steward | systems-engineer | 42,762 | 4,776 | 37 | 16 | 2 | 4 | 18 | 21 |
| execution/reflection | component-steward | steward | reflector | 13,053 | 1,198 | 11 | 28 | 5 | 3 | 53 | 0 |
| execution/research | component-steward | steward | researcher | 35,251 | 3,859 | 36 | 14 | 2 | 1 | 20 | 26 |
| execution/review | component-steward | steward | self-reviewer | 40,742 | 4,529 | 39 | 13 | 2 | 5 | 19 | 22 |
| execution/testing | component-steward | steward | designer | 46,106 | 5,266 | 34 | 23 | 2 | 4 | 17 | 20 |
| foundation/documentation | component-steward | steward | technical-writer | 28,318 | 3,167 | 45 | 17 | 2 | 7 | 28 | 0 |
| foundation/implementation | component-steward | steward | systems-engineer | 33,572 | 3,853 | 47 | 21 | 2 | 5 | 24 | 0 |
| foundation/reflection | component-steward | steward | reflector | 12,991 | 1,190 | 11 | 28 | 4 | 3 | 53 | 0 |
| foundation/research | component-steward | steward | researcher | 26,085 | 2,941 | 49 | 19 | 3 | 2 | 26 | 0 |
| foundation/review | component-steward | steward | self-reviewer | 31,516 | 3,601 | 50 | 17 | 2 | 6 | 24 | 0 |
| foundation/testing | component-steward | steward | designer | 37,041 | 4,360 | 43 | 28 | 2 | 5 | 22 | 0 |
| host-app/documentation | component-steward | steward | technical-writer | 28,389 | 3,184 | 45 | 17 | 2 | 7 | 28 | 0 |
| host-app/implementation | component-steward | steward | systems-engineer | 33,667 | 3,870 | 47 | 21 | 2 | 6 | 24 | 0 |
| host-app/reflection | component-steward | steward | reflector | 13,043 | 1,194 | 11 | 28 | 4 | 3 | 53 | 0 |
| host-app/research | component-steward | steward | researcher | 26,197 | 2,955 | 49 | 19 | 3 | 2 | 26 | 0 |
| host-app/review | component-steward | steward | self-reviewer | 31,859 | 3,645 | 50 | 17 | 2 | 6 | 25 | 0 |
| host-app/testing | component-steward | steward | designer | 37,122 | 4,377 | 43 | 28 | 2 | 5 | 22 | 0 |
| launcher-app/documentation | component-steward | steward | technical-writer | 28,245 | 3,162 | 46 | 17 | 2 | 7 | 27 | 0 |
| launcher-app/implementation | component-steward | steward | systems-engineer | 33,552 | 3,854 | 47 | 21 | 2 | 6 | 23 | 0 |
| launcher-app/reflection | component-steward | steward | reflector | 13,006 | 1,192 | 11 | 28 | 4 | 3 | 53 | 0 |
| launcher-app/research | component-steward | steward | researcher | 26,201 | 2,954 | 49 | 19 | 3 | 2 | 26 | 0 |
| launcher-app/review | component-steward | steward | self-reviewer | 31,683 | 3,620 | 50 | 17 | 2 | 6 | 24 | 0 |
| launcher-app/testing | component-steward | steward | designer | 37,018 | 4,360 | 43 | 28 | 2 | 5 | 21 | 0 |
| manager/documentation | component-steward | steward | technical-writer | 28,136 | 3,154 | 46 | 17 | 2 | 7 | 28 | 0 |
| manager/implementation | component-steward | steward | systems-engineer | 33,435 | 3,845 | 47 | 21 | 2 | 5 | 23 | 0 |
| manager/reflection | component-steward | steward | reflector | 13,031 | 1,195 | 11 | 28 | 4 | 3 | 53 | 0 |
| manager/research | component-steward | steward | researcher | 26,162 | 2,947 | 49 | 19 | 3 | 2 | 26 | 0 |
| manager/review | component-steward | steward | self-reviewer | 31,509 | 3,604 | 50 | 17 | 2 | 6 | 24 | 0 |
| manager/testing | component-steward | steward | designer | 36,865 | 4,343 | 43 | 29 | 2 | 5 | 21 | 0 |
| mcp-app/documentation | component-steward | steward | technical-writer | 28,133 | 3,166 | 46 | 17 | 2 | 7 | 27 | 0 |
| mcp-app/implementation | component-steward | steward | systems-engineer | 33,415 | 3,851 | 47 | 21 | 2 | 6 | 23 | 0 |
| mcp-app/reflection | component-steward | steward | reflector | 13,051 | 1,199 | 11 | 28 | 4 | 3 | 53 | 0 |
| mcp-app/research | component-steward | steward | researcher | 26,192 | 2,959 | 49 | 19 | 3 | 2 | 26 | 0 |
| mcp-app/review | component-steward | steward | self-reviewer | 31,567 | 3,619 | 50 | 17 | 2 | 6 | 24 | 0 |
| mcp-app/testing | component-steward | steward | designer | 36,877 | 4,358 | 43 | 29 | 2 | 5 | 21 | 0 |
| planner/documentation | component-steward | steward | technical-writer | 28,392 | 3,182 | 45 | 17 | 3 | 6 | 27 | 0 |
| planner/implementation | component-steward | steward | systems-engineer | 30,694 | 3,479 | 42 | 23 | 3 | 6 | 26 | 0 |
| planner/planning | component-steward | steward | planner | 28,999 | 3,316 | 44 | 19 | 9 | 4 | 24 | 0 |
| planner/reflection | component-steward | steward | reflector | 13,250 | 1,219 | 11 | 28 | 6 | 3 | 52 | 0 |
| planner/research | component-steward | steward | researcher | 26,423 | 2,981 | 49 | 19 | 4 | 2 | 26 | 0 |
| planner/review | component-steward | steward | self-reviewer | 28,775 | 3,240 | 45 | 19 | 3 | 6 | 27 | 0 |
| planner/testing | component-steward | steward | designer | 34,145 | 3,980 | 38 | 31 | 3 | 5 | 23 | 0 |
| platform/documentation | component-steward | steward | technical-writer | 28,296 | 3,164 | 45 | 17 | 3 | 7 | 28 | 0 |
| platform/implementation | component-steward | steward | systems-engineer | 33,555 | 3,850 | 47 | 21 | 2 | 6 | 24 | 0 |
| platform/reflection | component-steward | steward | reflector | 13,058 | 1,198 | 11 | 28 | 4 | 3 | 53 | 0 |
| platform/research | component-steward | steward | researcher | 26,211 | 2,955 | 49 | 19 | 3 | 2 | 26 | 0 |
| platform/review | component-steward | steward | self-reviewer | 31,722 | 3,617 | 50 | 17 | 2 | 6 | 24 | 0 |
| platform/testing | component-steward | steward | designer | 37,050 | 4,357 | 43 | 28 | 2 | 5 | 21 | 0 |
| project/documentation | component-steward | steward | technical-writer | 28,349 | 3,179 | 45 | 17 | 2 | 7 | 28 | 0 |
| project/implementation | component-steward | steward | systems-engineer | 30,639 | 3,464 | 42 | 23 | 2 | 6 | 26 | 0 |
| project/reflection | component-steward | steward | reflector | 13,034 | 1,191 | 11 | 28 | 4 | 3 | 53 | 0 |
| project/research | component-steward | steward | researcher | 26,251 | 2,956 | 49 | 19 | 3 | 2 | 26 | 0 |
| project/review | component-steward | steward | self-reviewer | 28,598 | 3,216 | 45 | 19 | 2 | 7 | 27 | 0 |
| project/testing | component-steward | steward | designer | 34,095 | 3,974 | 38 | 31 | 2 | 6 | 23 | 0 |
| release/documentation | component-steward | steward | technical-writer | 28,270 | 3,167 | 45 | 17 | 3 | 6 | 28 | 0 |
| release/implementation | component-steward | steward | systems-engineer | 33,552 | 3,856 | 47 | 21 | 2 | 5 | 24 | 0 |
| release/reflection | component-steward | steward | reflector | 13,088 | 1,196 | 11 | 28 | 5 | 3 | 53 | 0 |
| release/research | component-steward | steward | researcher | 26,227 | 2,954 | 49 | 19 | 3 | 2 | 26 | 0 |
| release/review | component-steward | steward | self-reviewer | 31,562 | 3,608 | 50 | 17 | 2 | 6 | 24 | 0 |
| release/testing | component-steward | steward | designer | 36,999 | 4,356 | 43 | 28 | 2 | 5 | 21 | 0 |
| reviewer/code-quality | council-reviewer | reviewer | reviewer | 28,356 | 3,165 | 45 | 21 | 3 | 6 | 25 | 0 |
| reviewer/documentation | reviewer-component | steward | technical-writer | 28,982 | 3,219 | 44 | 17 | 2 | 9 | 27 | 0 |
| reviewer/extensibility | council-reviewer | reviewer | reviewer | 28,375 | 3,169 | 45 | 21 | 3 | 6 | 25 | 0 |
| reviewer/implementation | reviewer-component | steward | systems-engineer | 34,267 | 3,909 | 46 | 21 | 2 | 8 | 23 | 0 |
| reviewer/performance | council-reviewer | reviewer | reviewer | 28,341 | 3,168 | 45 | 21 | 3 | 6 | 25 | 0 |
| reviewer/reflection | reviewer-component | steward | reflector | 13,737 | 1,260 | 10 | 27 | 7 | 3 | 52 | 0 |
| reviewer/research | reviewer-component | steward | researcher | 26,205 | 2,951 | 49 | 19 | 3 | 2 | 26 | 0 |
| reviewer/review | reviewer-component | steward | self-reviewer | 32,337 | 3,668 | 49 | 17 | 2 | 8 | 24 | 0 |
| reviewer/security | council-reviewer | reviewer | reviewer | 28,334 | 3,168 | 45 | 21 | 3 | 6 | 25 | 0 |
| reviewer/test-coverage | council-reviewer | reviewer | reviewer | 28,381 | 3,170 | 45 | 21 | 3 | 6 | 25 | 0 |
| reviewer/testing | reviewer-component | steward | designer | 37,730 | 4,412 | 42 | 28 | 2 | 7 | 21 | 0 |
| service/documentation | component-steward | steward | technical-writer | 27,810 | 3,117 | 46 | 18 | 2 | 6 | 28 | 0 |
| service/implementation | component-steward | steward | systems-engineer | 33,071 | 3,802 | 48 | 21 | 2 | 5 | 23 | 0 |
| service/reflection | component-steward | steward | reflector | 12,890 | 1,178 | 11 | 28 | 3 | 3 | 54 | 0 |
| service/research | component-steward | steward | researcher | 25,901 | 2,919 | 50 | 20 | 2 | 2 | 27 | 0 |
| service/review | component-steward | steward | self-reviewer | 31,212 | 3,569 | 51 | 17 | 2 | 6 | 24 | 0 |
| service/testing | component-steward | steward | designer | 36,546 | 4,308 | 43 | 29 | 1 | 5 | 21 | 0 |
| shell/documentation | component-steward | steward | technical-writer | 27,806 | 3,122 | 46 | 18 | 2 | 6 | 28 | 0 |
| shell/implementation | component-steward | steward | systems-engineer | 33,072 | 3,809 | 48 | 21 | 2 | 5 | 23 | 0 |
| shell/reflection | component-steward | steward | reflector | 12,900 | 1,179 | 11 | 28 | 3 | 3 | 54 | 0 |
| shell/research | component-steward | steward | researcher | 25,923 | 2,923 | 50 | 19 | 2 | 2 | 27 | 0 |
| shell/review | component-steward | steward | self-reviewer | 31,209 | 3,575 | 51 | 17 | 2 | 6 | 24 | 0 |
| shell/testing | component-steward | steward | designer | 36,531 | 4,313 | 43 | 29 | 1 | 5 | 21 | 0 |
| team/documentation | component-steward | steward | technical-writer | 28,006 | 3,152 | 46 | 17 | 2 | 7 | 28 | 0 |
| team/implementation | component-steward | steward | systems-engineer | 33,267 | 3,838 | 48 | 21 | 2 | 5 | 23 | 0 |
| team/reflection | component-steward | steward | reflector | 12,982 | 1,192 | 11 | 28 | 4 | 3 | 53 | 0 |
| team/research | component-steward | steward | researcher | 26,064 | 2,944 | 49 | 19 | 3 | 2 | 27 | 0 |
| team/review | component-steward | steward | self-reviewer | 31,403 | 3,605 | 50 | 17 | 2 | 6 | 24 | 0 |
| team/testing | component-steward | steward | designer | 36,733 | 4,341 | 43 | 29 | 2 | 5 | 21 | 0 |
| ui/documentation | component-steward | steward | technical-writer | 28,173 | 3,183 | 46 | 17 | 3 | 7 | 27 | 0 |
| ui/implementation | component-steward | steward | systems-engineer | 33,435 | 3,871 | 47 | 21 | 3 | 6 | 23 | 0 |
| ui/reflection | component-steward | steward | reflector | 13,182 | 1,222 | 11 | 28 | 5 | 3 | 53 | 0 |
| ui/research | component-steward | steward | researcher | 26,348 | 2,988 | 49 | 19 | 4 | 2 | 26 | 0 |
| ui/review | component-steward | steward | self-reviewer | 31,592 | 3,637 | 50 | 17 | 3 | 6 | 24 | 0 |
| ui/testing | component-steward | steward | designer | 36,922 | 4,378 | 43 | 29 | 2 | 5 | 21 | 0 |
| verification/documentation | component-steward | steward | technical-writer | 28,177 | 3,152 | 46 | 17 | 2 | 7 | 28 | 0 |
| verification/implementation | component-steward | steward | systems-engineer | 33,498 | 3,842 | 47 | 21 | 2 | 6 | 24 | 0 |
| verification/reflection | component-steward | steward | reflector | 13,013 | 1,193 | 11 | 28 | 4 | 3 | 53 | 0 |
| verification/research | component-steward | steward | researcher | 26,167 | 2,949 | 49 | 19 | 3 | 2 | 26 | 0 |
| verification/review | component-steward | steward | self-reviewer | 31,591 | 3,607 | 50 | 17 | 2 | 6 | 24 | 0 |
| verification/testing | component-steward | steward | designer | 36,952 | 4,345 | 43 | 29 | 2 | 5 | 21 | 0 |
| web-app/documentation | component-steward | steward | technical-writer | 28,228 | 3,178 | 46 | 17 | 3 | 7 | 27 | 0 |
| web-app/implementation | component-steward | steward | systems-engineer | 33,524 | 3,869 | 47 | 21 | 3 | 6 | 23 | 0 |
| web-app/reflection | component-steward | steward | reflector | 13,134 | 1,212 | 11 | 28 | 5 | 3 | 53 | 0 |
| web-app/research | component-steward | steward | researcher | 26,307 | 2,977 | 49 | 19 | 4 | 2 | 26 | 0 |
| web-app/review | component-steward | steward | self-reviewer | 31,709 | 3,636 | 50 | 17 | 3 | 6 | 24 | 0 |
| web-app/testing | component-steward | steward | designer | 37,015 | 4,377 | 43 | 28 | 2 | 5 | 21 | 0 |
| workflow/documentation | component-steward | steward | technical-writer | 29,367 | 3,290 | 44 | 17 | 3 | 7 | 27 | 3 |
| workflow/implementation | component-steward | steward | systems-engineer | 34,792 | 4,001 | 46 | 20 | 3 | 6 | 23 | 3 |
| workflow/reflection | component-steward | steward | reflector | 13,153 | 1,213 | 11 | 28 | 5 | 3 | 53 | 0 |
| workflow/research | component-steward | steward | researcher | 27,317 | 3,082 | 47 | 18 | 4 | 2 | 25 | 4 |
| workflow/review | component-steward | steward | self-reviewer | 32,798 | 3,752 | 48 | 16 | 3 | 6 | 23 | 3 |
| workflow/testing | component-steward | steward | designer | 38,143 | 4,489 | 42 | 28 | 2 | 5 | 21 | 3 |

## Appendix B — Evidence map and reproduction

- `.audit-work/rendered/<component>__<activity>.json` — full `inspect --json` output for 201
  model activities (request input/options, actor, placeholders).
- `.audit-work/rendered-txt/<component>__<activity>.txt` — plain `request.input` strings;
  `.audit-work/rendered-txt/INDEX.md` lists all 201 with sizes.
- `.audit-work/rendered-index.json` — actor, role, profile, tools, output-schema and
  placeholder metadata.
- `.audit-work/sections.json` — parsed top-level section sizes per prompt.
- `.audit-work/tables.md` — generated appendix tables.
- `.audit-work/doc-drift.md`, `.audit-work/retired-refs.md`, `.audit-work/duplication.md` —
  detailed teammate memos (working evidence).

Direct reproduction:

```bash
node dist/apps/cli/src/index.js inspect direction planning --json
node dist/apps/cli/src/index.js inspect reviewer security --json
node dist/apps/cli/src/index.js inspect reviewer review --json
node dist/apps/cli/src/index.js inspect delivery implementation --json
node dist/apps/cli/src/index.js inspect delivery release --json   # host-only refusal
```

Council schema check:

```bash
node dist/apps/cli/src/index.js inspect reviewer security --json \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['request']['options']['outputSchema']['properties']['kind'])"
```
