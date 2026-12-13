# ArcNexus needs a change in strategy

I went back through the original objectives, the benchmark, the historical experiments, the current staging source, the component specifications, and the actual PostgreSQL records from the isolated experiments.

My conclusion is that **ArcNexus is attempting to optimize a process whose fundamental execution model is too expensive, using a feedback system that increasingly studies itself.**

We have made substantial improvements to individual capabilities. We have also introduced considerable complexity without establishing that those capabilities collectively improve software delivery.

I still believe the underlying concept is viable. But I would change our development strategy significantly before spending another substantial amount of inference on these experiments.

## 1. Where we actually are

The original vision is sound.

- **Planner** establishes objectives and measurable goals.
- **Architect** designs the organization, standards, responsibilities, operations and instructions.
- **Director** determines the most effective strategy for accomplishing a goal.
- **Component stewards** execute their responsibilities within well-defined boundaries.
- **Reviewer** independently verifies the assembled result.
- **Reflection** identifies opportunities to improve future execution.
- **Release** delivers verified results.
- **Refine** continuously repeats the process, improving both the software and the organization producing it.

The economic objective is equally important. Use capable reasoning models where their judgment matters and smaller, less expensive models where responsibilities are sufficiently constrained.

The problem is that we have not yet demonstrated that our decomposition of work makes development more efficient or reliable.

### The performance comparison

| Measurement | Direct Codex benchmark | ArcNexus |
|---|---:|---:|
| First feature commit | 20m 27s | No completed feature delivery |
| Both reference implementations | 44m 25s | Neither delivered |
| Prioritized concurrency target | — | 30 minutes |
| Historical unsuccessful attempt | — | Over 5 hours |
| Latest five Architect updates | — | 14m 14s Host time |
| Guide improvements from those updates | — | 0 |
| Accepted Reflection proposals | — | 0 |
| Reported input tokens | Unavailable | 3,379,100 across five updates |

The direct benchmark used controlled workers for parts of its staging proof, and the interactive App Server verification came afterward. It therefore does not establish equivalent end-to-end qualification. It does establish that the underlying engineering work is tractable within a dramatically shorter period.

[Original benchmark](</home/adrian/.local/state/arcnexus/reference-benchmark-809-810/benchmark-report.md>) · [Interactive verification](</home/adrian/.local/state/arcnexus/reference-benchmark-809-810/interactive-app-server-report.md>) · [Latest experiment](</home/adrian/.local/state/arcnexus/842-unguided-84754466.nl3e5Jkj/results.md>)

### We are getting worse at optimization

| Five-round experiment | Previous | Latest |
|---|---:|---:|
| Starting revision | `2152dd95` | `84754466` |
| Host time | 8m 42s | 14m 14s |
| Reported input | 2.76M | 3.38M |
| Output tokens | 15,976 | 28,596 |
| Guide changes | 0 | 0 |
| Verified improvements | 0 | 0 |

We increased Host time by **63.5%** and nearly doubled output while producing the same result.

The recent changes improved the system's ability to describe its assessment. They did not establish its ability to improve the project.

That distinction should drive everything we do next.

---

# 2. The five fundamental problems

## Problem 1 — Architect is trapped in a feedback loop about itself

This is the most important discovery from my investigation.

I queried the isolated PostgreSQL database directly, read-only, to determine what information was actually available to Architect.

The database contains 66 command receipts.

| Command | Receipts |
|---|---:|
| `architecture update` | 59 |
| `task run` | 5 |
| `task plan` | 2 |

**The last 52 commands were all architecture updates.**

The recorded model activations are similarly concentrated.

| Component | Activations |
|---|---:|
| Architecture | 95 |
| Reviewer | 53 |
| Execution | 19 |
| Direction | 17 |
| Launcher | 7 |
| Database | 5 |
| Coordination | 4 |
| Host | 1 |
| Planner | 1 |

Even more revealing, the only components that have recorded actual Reflection activations in this database are Architecture and Reviewer.

That explains why all nine grouped findings from the latest experiment concern those two components.

We built a system for learning from engineering experience, then repeatedly exercised the learning system without generating meaningful new engineering experience.

Every additional architecture update increases the proportion of evidence about architecture updates.

### What Architect actually investigated

Across the latest five rounds, the explicit Architect file reads included only four distinct component specifications.

| Component specification | Reads |
|---|---:|
| Reviewer | 4 |
| Team | 2 |
| Capacity | 1 |
| Verification | 1 |

Each report nevertheless recorded coverage of all 29 components.

There is a particularly revealing entry from the fifth round's assessment, retained at sequence `323264`.

> Survey records failed checks and a handoff. Current persistence and recovery behavior were not exercised.

That was its assessment of Coordination, one of the principal components responsible for the failure we originally wanted it to learn from.

For DB, it recognized that historical Database observations could not establish coverage of the current `db-app` component.

It moved on.

**We have taught Architect how to account for its incomplete investigation without requiring it to resolve the architectural deficiencies that investigation exposes.**

### What I would change

Architect should have two complementary sources of improvement opportunities.

1. **Execution-driven improvement** from measured performance, failures, repairs, handoffs and steward proposals.
2. **Architecture-driven improvement** from examining the current architecture for contradictions, duplication, excessive complexity, poor responsibility boundaries, ineffective instructions and unnecessarily expensive procedures.

The second source must work even when there are no historical executions.

Architect should be capable of improving a newly initialized project with an empty database.

---

## Problem 2 — The component specifications have become enormous and difficult to optimize

I measured the actual component specifications on staging.

| Measurement | Current state |
|---|---:|
| Components | 29 |
| Combined component specification size | 771,575 bytes |
| Component purposes alone | 456,131 characters |
| Execution specification | 69,947 bytes |
| Architecture specification | 39,766 bytes |
| Workflow specification | 36,665 bytes |
| Agent specification | 36,413 bytes |

Approximately 59% of the combined specification size is component purpose text.

Many of these purposes read like comprehensive design documents, implementation histories, operating manuals and acceptance specifications combined.

For example, [Coordination's specification](</home/adrian/Projects/arcnexus/.arc/architecture/components/coordination.yaml>) begins by describing sequential execution and the SQLite store. Its [locked contract](</home/adrian/Projects/arcnexus/packages/coordination/contract.md>) also governs hosted PostgreSQL execution, distributed claims, leases, staging integration and recovery.

The distinction between those environments matters enormously for prioritized concurrency.

I also found that all 29 components declare precisely the same ordinary activity sequence.

```text
Documentation
    ↓
Testing
    ↓
Implementation
    ↓
Review
```

Reflection follows the contribution.

This uniformity is suspicious when the responsibilities range from persistent database management to terminal presentation and web development.

There are 29 separately authored documentation instructions, 29 testing instructions and 29 implementation instructions. Some specialization is valuable, but the current structure deserves a serious duplication audit.

### A more serious discovery

Architect is currently instructed through its TypeScript response builder to return complete file contents for guide changes.

[Architecture response builder](</home/adrian/Projects/arcnexus/packages/architecture/src/assignment.ts#L54>) · [Proposal preparation](</home/adrian/Projects/arcnexus/packages/architecture/src/decode-proposal.ts#L260>)

Think about what this means economically.

Changing a paragraph of instructions in a 70 KB component specification can require generating the entire 70 KB file again, preserving every unrelated detail.

Meanwhile, ordinary stewards already have a checked-edit mechanism supporting exact replacement anchors.

This creates a substantial incentive against broad architectural changes. It also increases the probability of accidental unrelated changes and malformed responses.

I cannot prove it caused the previous preference for small batches, but it is a very credible contributing factor.

### What I would change

I would simplify the specification model around its existing concepts.

| Concept | Responsibility |
|---|---|
| Component purpose | What the component owns, why it exists, and its essential invariants |
| Role | Generic instructions shared by everyone performing that kind of work |
| Activity | Component-specific procedure and expected outcome |
| Standard | Reusable conventions and quality requirements |
| Operation | Authorized capability and parameters |
| Contract | Observable obligations and compatibility requirements |
| Historical evidence | What actually happened |

A clarification should have one canonical home.

For example, every component should not need its own explanation of how to conduct an effective code review. The Reviewer or relevant shared role should carry that procedure. The component activity should explain what is special about reviewing that component.

I would also let Architect submit **precise, baseline-checked edits through the existing transformation machinery**, with the Host constructing the complete exact proposal for approval.

That would preserve the approval model while making meaningful changes across many specifications substantially cheaper.

---

## Problem 3 — We have confused collecting evidence with making evidence useful

The Data SDK and PostgreSQL evidence store were necessary improvements. I would retain them.

The problem is the interface between that information and the model.

Today Architect can query receipts, outcomes, checks, handoffs, proposals, activities, artifacts, reflections and findings.

But discovering an actionable problem still entails reconstructing a great deal of the execution history manually.

The latest experiment illustrates this.

- One history response contained approximately 6.8 MB of retained data.
- Other responses exceeded 2 MB.
- Seven of eight explicit comparative-assessment queries were refused because required inputs were missing.
- The same implementation sources were repeatedly examined despite unchanged recorded hashes.
- Architect repeatedly identified retrieval problems while trying to investigate earlier retrieval problems.

These response sizes are retained payload measurements. They do not establish precisely how much the provider consumed.

The current [project-history tool](</home/adrian/Projects/arcnexus/packages/architecture/src/tools.ts#L33>) also advertises an open-ended input object, while the individual actions enforce more specific schemas elsewhere.

We are asking the model to discover how to ask questions before it can investigate the underlying problem.

### What Architect actually needs

I would retain the existing database and introduce better projections through its existing Data SDK.

Architect should be able to answer questions such as:

- Which activities consume the most time relative to their results?
- Which assignments have repeated without advancing acceptance?
- Which owner handoffs resulted in rework?
- Which checks repeatedly execute against unchanged inputs?
- Which stewards encounter the most inaccessible information?
- Which responsibilities are duplicated across components?
- Which instructions repeatedly fail to produce their intended outcome?
- Which architectural changes have actually improved subsequent executions?
- Which parts of the architecture have received little meaningful investigation?

These should be inexpensive queries whose results contain precise references to the underlying observations.

I would also give Architect effective search across the captured repository, including the ability to retrieve a particular activity or role without opening an entire component specification.

### Simplify the search model

I would organize discovery around four existing types of information.

| Information | What it answers |
|---|---|
| Architecture | What should happen? |
| Executions | What actually happened? |
| Proposals | What do the participants believe should improve? |
| Effects | Did our previous changes work? |

Everything else should be a searchable projection of those records.

We do not need another independent database, agent, memory system or learning framework.

---

## Problem 4 — Reflection is failing at the precise moment it should create improvement

The latest experiment produced two potentially useful Reflection proposals.

Both were rejected.

| Round | Reflection result |
|---|---|
| 1 | Completed without proposal |
| 2 | Proposal rejected |
| 3 | Completed without proposal |
| 4 | Proposal rejected |
| 5 | Completed without proposal |

Both rejected proposals used observations from the current and previous executions to substantiate a recurring problem.

The Host supplied the comparative information and subsequently refused the previous execution's citation.

The implementation is visible in [reflection.ts](</home/adrian/Projects/arcnexus/packages/execution/src/reflection.ts#L116>).

The [shared Reflector instructions](</home/adrian/Projects/arcnexus/.arc/architecture/roles/reflector.yaml>) also require local sequence identifiers, despite the comparison capability encouraging historical investigation.

This is exactly the kind of integration defect our isolated tests should have caught.

There is a second problem. The other 28 components essentially inherit their Reflection procedure from the shared role, with empty component-specific instructions. Sharing those instructions is sensible, but we have never demonstrated the complete process working against the real engineering contributions we are attempting to optimize.

### What Reflection should produce

Reflection should have one responsibility.

**Identify improvements to how future work is performed, grounded in the steward's actual experience.**

I would expect proposals to contain:

- The observed problem or successful workaround.
- The relevant activity, role, shared standard, operation or ownership boundary.
- The apparent reason the current architecture allowed the problem.
- The recommended architectural adjustment.
- The expected improvement.
- The repeatable observation that would demonstrate success.
- Original evidence references.

For example, a legitimate proposal from Coordination could be:

> Coordination repeatedly submitted checkpoints to Database before confirming that the migration prerequisite was present. Update Coordination's implementation activity and the shared supplier-handoff standard to require the existing prerequisite check before requesting Database verification. Success is demonstrated when Database can begin upgrade verification without returning an incomplete checkpoint.

An implementation request to change a particular PostgreSQL function would belong to Director-managed engineering work.

Reflection should be able to report that an architectural improvement depends on a missing platform capability. It should leave implementation strategy to Director.

I would preserve this distinction throughout the proposal lifecycle.

### The most important repair

An invalid citation must be correctable without losing the proposal or repeating the entire assessment.

Similarly, Architect should be able to correct a malformed source reference without repeating its entire investigation.

In the latest experiment, two rejected Architect responses consumed approximately **179 seconds and 849,105 reported input tokens**.

We effectively repeated an expensive intellectual process because of an incorrect quotation and a directory supplied where a file was expected.

That is an architectural failure in the harness.

---

## Problem 5 — The execution model makes the economics of the original goal extremely difficult

This is the problem I would take most seriously before attempting another feature delivery.

I reconstructed the earlier prioritized concurrency attempt directly from the retained database.

The following are elapsed intervals between activity starts. They include any intervening Host operations.

| Activity | Elapsed until next activity |
|---|---:|
| Director planning | 3m 42s |
| Coordination documentation | 1m 32s |
| Coordination testing | 5m 41s |
| Coordination implementation | 3m 01s |
| Database documentation | 1m 30s |
| Database testing | 4m 26s |
| Database implementation | 7m 28s |
| Database review | 1m 50s |
| Database testing again | Started at 29m 10s |

That receipt contained 32 check observations.

At **29 minutes and 10 seconds**, we were revisiting Database testing. We had yet to finish the original Coordination contribution.

Our entire feature budget was 30 minutes.

Even if the remaining activities had been flawless, this execution strategy was already incapable of meeting the objective.

### Why the conversational benchmark was faster

The conversational implementation retained a coherent working understanding across the entire problem. It could discover a database requirement, adjust the interface, update a dependent caller, run the relevant test, and continue immediately.

ArcNexus introduces boundaries at which that understanding must be reconstructed.

Each boundary can involve:

- Establishing a new model context.
- Discovering relevant files.
- Reading procedures and standards.
- Understanding previous work.
- Performing verification.
- Recording evidence.
- Producing a structured response.
- Handing responsibility to another activation.

Those activities provide legitimate controls. Their cumulative cost is currently overwhelming the engineering work.

### What I would reconsider

We should preserve ownership while reducing unnecessary separation of intellectual work.

For example, Architect should be able to determine that a particular component benefits from a cohesive engineering activity that performs documentation, regression creation, implementation and focused verification in a continuous context.

Independent review and final acceptance remain separate.

Alternatively, we could preserve distinct activities while retaining a continuous model session across compatible activities belonging to the same steward, subject to proper capability transitions.

I would test both approaches eventually.

**An ownership boundary does not inherently require a fresh conversation for every procedural step.**

This is one of the biggest architectural assumptions we need to challenge.

---

# 3. There are also two significant configuration discrepancies

These need to be resolved before further comparative experiments.

## Model selection

You described the intended configuration as GPT-6.2 Sol for ordinary work and GPT-6.2 Astra for research.

The actual captured staging configuration is:

| Profile | Configured model |
|---|---|
| Sol | `gpt-6.1-sol` |
| Astra | `gpt-6-astra` |
| Terra | `gpt-6.1-terra` |
| Luna | `gpt-6-luna` |

I confirmed that the latest experiment actually used GPT-6.1 Sol for Architect and GPT-6 Luna for Reflection.

Earlier experiments used GPT-6.2 Sol.

[Execution profiles](</home/adrian/Projects/arcnexus/.arc/architecture/execution-profiles>)

We changed the model during the comparison without maintaining a consistent experimental baseline.

That does not explain all our problems, but it makes the comparisons less reliable.

## Database ownership

The saved goal explicitly requires Database to own migrations.

The current staging [DB application specification](</home/adrian/Projects/arcnexus/.arc/architecture/components/db-app.yaml>) describes a DB application that applies migrations authored by the model owners.

These are different architectures.

The isolated historical runs include a component named `database`. Current staging has `db-app`.

The fifth Architect assessment even noticed the discrepancy in historical component identity but did not resolve it.

We need to reconcile which architectural improvements from the previous isolated work are actually represented in the current project before expecting another feature attempt to succeed.

### Architect and Director responsibilities remain insufficiently separated

I also found that the current [TypeScript Architect response builder](</home/adrian/Projects/arcnexus/packages/architecture/src/assignment.ts#L74>) still provides explicit instructions for constructing assignments, sequencing suppliers and defining implementation targets.

This is particularly concerning given our previous discussions.

Architect should retain authority to design ownership, dependencies, operations and requirements. Director should determine execution assignments and sequencing. The missing-operation prerequisite is the narrowly defined exception.

The current implementation still exposes substantially broader assignment concepts to Architect.

We should reconcile that with the applicable locked contracts and remove component-specific behavioral instructions from TypeScript.

---

# 4. How I would redesign continuous architectural improvement

I would make `architecture update` operate as a continuous optimization process with five internal steps.

These are steps within Architect's existing assessment activity. I would avoid introducing five additional agents or separate model activations.

```mermaid
flowchart TD
    A[Current architecture and approved objectives] --> C[Discover opportunities]
    B[Execution history and steward proposals] --> C
    C --> D[Investigate causes]
    D --> E[Design integrated improvements]
    E --> F[Prepare exact architecture changes]
    F --> G[Validate and approve]
    G --> H[Exercise changed activities]
    H --> I[Measure actual effects]
    I --> B
```

## Step 1 — Discover opportunities across the project

Architect begins with an inexpensive project-wide assessment.

It examines:

- Current architecture structure.
- Component responsibilities and overlapping ownership.
- Activity sequences and operation grants.
- Instruction duplication and contradictions.
- Complexity and excessive context.
- Execution performance and failures.
- Unresolved steward proposals.
- Previously changed guidance awaiting verification.

The system should supply the means to discover these opportunities.

Architect should decide which are important.

There should be no operator-provided issue list in an unguided experiment.

## Step 2 — Investigate the underlying causes

Architect distinguishes between:

- A defective instruction.
- A missing or incorrectly bound operation.
- An ineffective activity sequence.
- A poor ownership boundary.
- A contradictory standard.
- An implementation defect.
- Insufficient information.
- An already addressed issue awaiting measurement.

It follows evidence as deeply as necessary to make a sound architectural decision.

It should avoid repeatedly investigating an unchanged implementation defect once its architectural implications have been established.

## Step 3 — Resolve every supported architectural improvement it discovers

This must become the central expectation of the Architect instructions.

When Architect discovers that an activity instruction is ineffective and has sufficient information to correct it, I expect it to prepare the correction during that assessment.

When the same problem affects multiple components, it should address the shared cause and reconcile affected component instructions together.

When a different independent improvement is discovered, it should include that improvement in the same proposal whenever coherent and supportable.

It should actively look for opportunities to remove unnecessary instructions, responsibilities, checks and handoffs.

**Deleting unnecessary architecture is a successful outcome.**

I would avoid file-count quotas. A shared-role correction affecting 29 components may be considerably more valuable than changing 29 separate files.

But we should measure that reach and demonstrate the improvement.

## Step 4 — Apply one coherent, exact batch

Architect prepares the proposed edits. The Host materializes and verifies the complete candidate, preserving the existing approval requirements.

For ordinary architecture work, verification should concentrate on:

- Ownership consistency.
- Valid activity specifications.
- Available operations.
- Profile compatibility.
- Resolved references.
- Contract compatibility.
- Relevant behavioral checks of the resulting instructions.

We should avoid general repository and hosted engineering checks for ordinary guide-only changes.

## Step 5 — Measure whether the change worked

Every proposed improvement should have an observable expectation.

For instance:

| Architectural improvement | Expected observation |
|---|---|
| Improve evidence retrieval | Fewer rejected lookups and repeated reads |
| Consolidate duplicated instructions | Smaller activation context with equivalent task success |
| Improve supplier handoff | Fewer returned checkpoints |
| Remove redundant verification | Fewer checks with unchanged acceptance |
| Improve testing activity | Correct failing regression established sooner |
| Change execution profile | Comparable acceptance at lower measured cost |
| Consolidate activities | Lower elapsed time without increased repairs |

A subsequent execution supplies the observation.

Architect then determines whether to retain, improve or reverse its previous decision.

This is the feedback cycle we have been missing.

---

# 5. How I would simplify the system

I would make simplification an explicit architectural objective.

We have accumulated several overlapping concepts that deserve consolidation.

| Existing complexity | Proposed simplification |
|---|---|
| Component purposes containing extensive procedural guidance | Concise responsibility and invariants |
| Repeated procedures across component specifications | Canonical shared roles and standards |
| Full-file Architect responses | Existing checked transformations materialized into exact approval diffs |
| Different citation formats for different activities | One project-scoped evidence reference |
| Separate history lookup conventions | One typed Data SDK query model |
| Repeated full assessment after validation errors | Local repair of the retained response |
| Repeated reclassification of unchanged findings | Retain decisions until relevant evidence changes |
| Separate assignment instructions in Architect and Director | Director owns execution strategy |
| Identical activity structures across every component | Architect-selected procedures appropriate to the responsibility |
| Multiple expensive model activations for related work | Continuous compatible steward context |

I would also examine whether proposals and findings need to remain as separate substantial concepts.

My preference is:

- A **proposal** is a steward's recommended architectural improvement.
- A **decision** is Architect's disposition of that recommendation or its own discovery.
- An **effect** is the observed result of applying the decision.

The rest can be derived from execution history and Git.

We should be very reluctant to create another persistent abstraction unless the existing ones demonstrably cannot express the required behavior.

---

# 6. What I would test next

**I would not run another five-round unguided experiment yet.**

We have sufficient evidence that repeating the current configuration produces disappointing results.

Instead, I would conduct the following experiments in order.

## Experiment A — Prove that the improvement pipeline works mechanically

No live inference is needed initially.

Use the exact retained responses and evidence from the failed experiments.

| Test | Required result |
|---|---|
| Replay Round 2's rejected Reflection proposal | Properly grounded proposal becomes discoverable |
| Replay Round 4's rejected proposal | Same result |
| Replay an unchanged implementation finding | Ordinary discovery recognizes the prior disposition |
| Replay a malformed Architect citation | Correction preserves the rest of the assessment |
| Retrieve a previous assessment after a guide commit | Earlier evidence remains available with correct change attribution |
| Apply small edits across large component specifications | Exact reviewed candidate generated without reproducing complete unrelated content |
| Query historical Database work | Prior identity is discoverable without falsely equating it with current ownership |

We already possess the failing examples.

This is the least expensive way to establish that the next model experiment has a chance of succeeding.

## Experiment B — Test Architect's independent ability to discover problems

This is the most important new experiment I recommend.

Create an isolated copy of the existing project containing known architectural deficiencies drawn from real historical failures.

Prepare a private evaluation record outside the project identifying the deficiencies and acceptable outcomes.

Do not expose that evaluation record to Architect.

Run one unguided `architecture update`.

No feedback. No supplied findings. No instructions directing it toward the deliberately selected deficiencies.

Evaluate independently:

- Which deficiencies did it discover?
- Which did it correctly diagnose?
- Which did it directly correct?
- Which unsupported conclusions did it reach?
- Did it discover additional legitimate improvements?
- Did it simplify existing architecture?
- How much time and inference did it consume?

This gives us a way to measure Architect's effectiveness beyond whether it produced a proposal.

We can repeat the identical experiment against different instructions and capabilities while holding the evaluation conditions constant.

## Experiment C — Test continuous improvement through actual engineering

Use a small, representative engineering task involving two components and an actual supplier dependency.

Ideally, derive it from the existing Coordination–Database failure.

Execute the task once in isolation.

Allow the participating stewards to complete Reflection.

Then run an unguided architecture update against that experience.

If the architectural changes are approved, repeat the same engineering task from equivalent starting conditions.

```text
Engineering attempt A
        ↓
Steward reflections
        ↓
Architecture update
        ↓
Approved architecture changes
        ↓
Engineering attempt B
        ↓
Compare actual performance and quality
```

This is a much stronger experiment than repeatedly updating architecture without exercising the resulting organization.

It tests whether ArcNexus can actually learn.

## Experiment D — Measure the cost of component decomposition

Take the same representative engineering task and compare:

1. Existing separate documentation, testing, implementation and review activations.
2. A continuous steward session with the existing activities.
3. A consolidated engineering activity with independent review.

Keep acceptance, ownership, captured inputs and required verification equivalent.

Measure which arrangement delivers the correct result most economically.

We should allow the evidence to determine whether our current assumptions about activity granularity are valid.

## Experiment E — Resume prioritized concurrency

Only after the preceding experiments establish meaningful progress.

Run the complete focused workflow in isolation.

- Planner establishes the intended outcomes.
- Architect reconciles the architecture with those outcomes.
- Director generates the strategy.
- Inspect the strategy before dispatch.
- Execute the actual task.
- Exercise the real Compose services.
- Independently verify and publish to isolated staging.

The existing **30-minute Task Run acceptance threshold** remains in force.

If the process is already demonstrably incapable of meeting the objective, we stop earlier, retain the evidence and diagnose it.

No Refine until the focused workflow demonstrates success.

---

# 7. How to achieve the model economics you originally envisioned

I continue to believe the Astra, Sol, Terra and Luna model strategy is one of the strongest potential advantages of ArcNexus.

But assigning smaller models to poorly defined responsibilities will magnify our existing problems.

First, establish a reliable process using a consistent capable model. Then measure which responsibilities can be transferred economically.

My eventual candidate arrangement would be:

| Responsibility | Initial candidate profile |
|---|---|
| Complex architectural reasoning | Astra or Sol |
| Architecture optimization | Sol |
| Planning | Sol |
| Director strategy | Sol |
| Complex implementation | Sol |
| Well-defined implementation | Terra |
| Scoped documentation | Terra or Luna |
| Deterministic testing procedures | Terra or Luna |
| Reflection | Luna |
| Independent complex review | Sol or Astra |
| Research | Astra |

These are hypotheses to test, not assumptions about model capabilities.

The system should eventually measure:

- First-pass acceptance.
- Time to accepted result.
- Unnecessary retries.
- Escalation frequency.
- Input, cached input and output.
- Attributable cost.
- Defects escaping independent review.
- Cost per successfully delivered outcome.

**Cost per successful outcome is the economic measurement that matters most.**

A smaller model that requires several corrections and a larger model to rescue it may be considerably more expensive than using the larger model initially.

Architect should eventually be able to propose execution-profile adjustments based on these observations using the same architecture approval process.

---

# 8. The strategy I recommend for the stalled goal

I would organize our remaining work into six milestones.

| Milestone | Deliverable | Success condition |
|---|---|---|
| **1. Repair the learning mechanism** | Reliable proposals, citations, retrieval and response recovery | Previously failed retained examples succeed |
| **2. Simplify architecture authoring** | Efficient guide editing, searchable specifications and clear role separation | Architect can cheaply investigate and change multiple related boundaries |
| **3. Prove independent optimization** | Blind architecture assessment experiment | Architect discovers and corrects meaningful deficiencies without steering |
| **4. Prove improvement through execution** | Representative two-component task before and after optimization | Equivalent or better quality with demonstrably better execution |
| **5. Deliver prioritized concurrency** | Complete #809 through ArcNexus | Verified isolated delivery within the existing 30-minute goal |
| **6. Deliver the storyboard pilot** | Complete #810 using prioritized concurrency | Verified isolated delivery with real interactive recording and retained evidence |

After those milestones, we can qualify continuous Refine operation and eventually incorporate Release.

I would keep the original benchmark implementations separate throughout. They remain valuable evaluation references.

I would also maintain the distinction between bootstrap work I perform directly and improvements that ArcNexus successfully authors itself.

---

# My assessment

The original idea has not been disproven. Several assumptions we made while implementing it have been seriously challenged.

We assumed that more explicit instructions would produce better agents. We assumed that more separate activities would produce better engineering discipline. We assumed that richer evidence would naturally produce better decisions. We assumed that repeated architectural assessments would produce continuous improvement.

We have not demonstrated those relationships.

My biggest mistake in the preceding development process was repeatedly treating each observed failure as justification for another mechanism, instruction or validation requirement without adequately measuring the cumulative burden those additions imposed on the system.

We need to reverse that tendency.

**I would make the next development effort primarily about subtraction, consolidation, effective information retrieval and proving that Architect can independently improve real engineering work.**

The first major victory should be an engineering task that ArcNexus performs poorly, learns from through its own Reflection and Architect mechanisms, and subsequently performs measurably better without our intervention.

Once we establish that capability, we have a credible path toward the continuously improving system you originally envisioned.

I have made no repository changes, started no inference jobs, and left shared staging untouched during this investigation. The original Codex goal remains preserved and blocked pending recovery of the process.