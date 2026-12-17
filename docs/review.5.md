I think we need to reconsider how we are designing agent behavior and how we are measuring it. The latest investigation uncovered a significant problem with our experimental methodology.

**We have been testing the tools and a small portion of the guidance. We have not been testing the complete agent instructions.**

That changes my interpretation of the previous results considerably.

## 1. Did we implement selectable Architect activities?

**Yes, although the selection mechanism is implicit.**

The current [project configuration](.arc/architecture/project.yaml#L26) declares:

```yaml
architect:
  component: architecture
  activity: updating
  feedbackActivity: refining
```

| Intended activity | Implemented activity | Mode | Selection |
|---|---|---|---|
| Optimize | `updating` | General | No feedback |
| Refine | `refining` | Focused | Feedback supplied |

To optimize the entire architecture:

```bash
arcnexus architecture update
```

To refine a particular aspect:

```bash
arcnexus architecture update "Improve how agents investigate historical evidence"
```

There is an important subtlety here. Running this command:

```bash
arcnexus architecture update "optimize"
```

Actually selects **refining**, because any nonempty feedback selects the focused activity.

The Web application uses the same feedback-based selection.

I verified the implementation directly through the Architecture plugin and ran all 17 Architecture assessment integration tests successfully.

### Are we using Optimize in our experiments?

The historical H1, H2 and H3 Architect assessments all used `updating`, which is our optimization activity.

The latest Experiment A used its permissions, but **did not use its complete instructions**.

I would also improve the selection mechanism. We should consider explicitly supporting named, catalog-defined Architect activities, such as:

```bash
arcnexus architecture update optimize
arcnexus architecture update refine "Improve investigation efficiency"
```

This would allow us to introduce additional specialized Architect activities without changing the implementation each time.

## 2. What are we actually testing?

This is the most consequential discovery.

I inspected the experimental harness and found the following.

| Experiment A investigation | Activity permissions | Complete activity instructions |
|---|---|---|
| Direction implementation | Architecture / Updating | No |
| Direction review | Architecture / Updating | No |
| Historical records | Architecture / Updating | No |
| Economics | Architecture / Updating | No |
| Duplicate verification | Architecture / Updating | No |
| Architectural admission | Architecture / Updating | No |
| Database predecessor | Database / Research | No |

The experimental harness constructs its own request using essentially:

```typescript
input: investigationStandard + question
```

See the [actual experimental harness](/home/adrian/.local/state/arcnexus/842-operational-f439ee02/condition-evidence/repository/turn.mts#L61).

It verifies the production activity's permissions and guidance availability, but then substitutes a simplified investigation prompt for the live inference.

That was useful for isolating the effect of the tools. It is inadequate for evaluating the effectiveness of our complete instructions.

### How much guidance are we excluding?

I generated representative activity requests through the current Architecture plugin.

| Activity | Approximate instruction words |
|---|---:|
| Architect — Updating | 2,300 |
| Architect — Refining | 1,916 |
| Database — Research | 6,912 |
| Experiment A shared investigation standard | 208 |

These are representative requests before supplying the actual experimental workload.

The Database research request is particularly concerning. It contains nearly 7,000 words even with a minimal placeholder assignment.

We have two separate questions to answer:

- Can an agent use our Shell and Data environment efficiently?
- Does our complete agent instruction architecture improve its ability to solve problems?

Our experiments have primarily addressed the first.

## 3. Can Architect still invoke the Director?

**Yes. That capability was preserved and narrowed.**

Architect can propose a `missingCapability` when an unavailable capability prevents the next architectural revision.

For example:

```json
{
  "missingCapability": {
    "id": "upgrade-probe",
    "need": "Verify receipt continuity across upgrades",
    "acceptance": "Read the same receipt after migration"
  }
}
```

After approval, the normal Director and steward workflow handles the prerequisite.

The implementation explicitly refuses:

- The retired `missingOperation` request.
- Architect-authored engineering assignments.
- Requests for an already declared capability.

See [Architecture assignment handling](packages/architecture/src/assignment.ts#L138) and [Architect delivery](packages/workflow/src/architect-run.ts#L82).

This is the appropriate separation of responsibilities.

However, I found another important distinction. The framework supports Architect-owned reusable scripts, but the current ArcNexus project configuration declares an empty script inventory, and `.arc/architecture/scripts` does not currently exist.

**We implemented the mechanism, but ArcNexus itself has not yet established a reusable operational script library.**

## 4. Are agents actually scripting?

I inspected the latest seven ArcNexus investigation transcripts.

| Invocation type | Count |
|---|---:|
| Shell Bash requests | 54 |
| Direct SQL requests | 37 |
| Shell discovery | 7 |
| Data discovery | 4 |
| **Total** | **102** |
| `arc-sql` invocations | **0** |
| Temporary script files | **0** |

There was some useful inline programming, including `jq` expressions and a Bash loop. But there was no meaningful use of the temporary scripting environment we built.

I also independently verified the resolved permissions of all 191 agent activities in their ordinary execution mode.

- 191 have Bash.
- 191 have `arc-sql`.
- Both Architect activities have both commands.
- Both Architect activities have 19 authorized analytical relations.

The capability is available.

The behavior is not emerging consistently.

## 5. Why I think the current instructions are ineffective

### We are accumulating procedures

Every time an agent misses something, we identify the omission and add a sentence telling it to avoid that mistake.

Individually, each instruction sounds reasonable. Collectively, we risk creating agents that spend their effort managing instructions instead of solving problems.

The latest correction illustrates this. It worked perfectly on the independent unseen dispatch exercise. During the broader experiment, the agent improved its revision comparison but lost an unrelated identity-preservation obligation.

That is consistent with a probabilistic attention and prioritization problem, although a single paired run cannot establish causation.

### We are teaching agents which tools exist without sufficiently teaching them how to investigate

The current [investigation standard](.arc/architecture/standards/investigation.md) already says:

> For related queries, comparisons or validation, prefer a set-based SQL query or a temporary program in one authorized Bash request.

That is a preference embedded among other instructions.

I would make computational investigation a central engineering discipline shared by every agent.

### We are allowing agents to discover their investigation strategy through tool calls

The agents frequently begin with reasonable statements of intent. But their subsequent behavior still involves incremental discovery, repeated searches and expanding retrieval.

A capable engineer would frequently work out the information requirements first, write a small investigation program, execute it, inspect the result and adjust.

That is the behavior we should cultivate.

## 6. The investigation behavior I would establish

I would introduce a concise, shared problem-solving standard built around the following sequence.

### Understand → Plan → Automate → Evaluate → Verify

| Stage | Expected behavior |
|---|---|
| Understand | Establish the actual decision, objectives and governing obligations. |
| Plan | Identify the evidence needed, where it resides and how to obtain it efficiently. |
| Automate | Compose commands, SQL and temporary programs around the investigation plan. |
| Evaluate | Interpret compact results, identify contradictions and resolve consequential uncertainties. |
| Verify | Check the conclusions against the original objectives and supporting evidence. |

The plan should be internal unless the activity requires an explicit planning artifact. We should avoid introducing additional model turns or mandatory planning documents.

For example, an agent investigating verification duplication should naturally consider writing a temporary program that:

1. Retrieves all applicable check records.
2. Groups matching execution identities.
3. Separates original and reused observations.
4. Computes elapsed time and failure distributions.
5. Identifies differences in applicable inputs.
6. Returns only the exceptional records and supporting references.

The model then spends its intelligence interpreting the results.

It should not spend its context window manually performing joins, counting observations and comparing hashes.

## 7. My revised recommendations

I would pause further incremental instruction additions and undertake a coherent instruction redesign.

| Priority | Recommendation |
|---|---|
| **1** | Audit the complete effective instructions of every agent activity. |
| **2** | Establish a shared problem-solving and computational investigation standard. |
| **3** | Consolidate overlapping, contradictory and unnecessarily procedural instructions. |
| **4** | Make temporary scripting and programmatic evidence analysis a core agent competency. |
| **5** | Establish the Architect-owned reusable script library through actual architectural adoption. |
| **6** | Make Architect activity selection explicit, extensible and observable. |
| **7** | Redesign the experimental methodology to measure full agents, instruction variants and behavioral variability. |

### Priority 1 is particularly important

I want to examine the actual assembled instructions, including:

- Project-level guidance.
- Shared operating standards.
- Role instructions.
- Component responsibilities.
- Activity-specific instructions.
- Assignment context.
- Historical evidence supplied automatically.
- Tool descriptions and output specifications.
- Recovery and correction instructions.

We should evaluate the combined result as a single instruction document experienced by the model.

A perfectly reasonable standard can become ineffective when surrounded by several thousand words of competing guidance.

## 8. Where deterministic improvements still make sense

I agree that inconsistent performance suggests a substantial probabilistic component.

I would reserve deterministic implementation for responsibilities where software has a clear advantage.

| Deterministic responsibility | Agent responsibility |
|---|---|
| Validate command authority | Choose an investigation strategy |
| Perform calculations and joins | Decide which relationships matter |
| Preserve evidence identities | Interpret their significance |
| Expose applicable recorded inputs | Determine which conditions affect the decision |
| Verify execution and ownership | Design the solution |
| Provide efficient scripting facilities | Create useful investigative programs |

I would avoid building bespoke deterministic handlers for the individual questions agents failed to answer. That would gradually recreate the operational architecture we just removed.

## 9. How I would change Experiment A

The next experiment should distinguish four treatments.

| Treatment | Purpose |
|---|---|
| Historical ArcNexus | Original operational baseline |
| Ordinary Codex | Conversational engineering baseline |
| ArcNexus with minimal guidance | Isolate Shell and Data overhead |
| ArcNexus with complete revised guidance | Measure actual agent effectiveness |

We should also exercise multiple agent roles, including Architect, Researcher, Systems Engineer, Designer, Reviewer and Director, with workloads appropriate to each.

Most importantly, we should use repeated independent observations sufficient to understand variability, with the experimental design agreed before execution. One response per question is insufficient to distinguish a meaningful improvement from normal model variability.

The results should include distributions, consistency, missed obligations, scripting behavior, repeated retrieval and useful evidence produced per unit of model effort.

---

**My strongest recommendation is to make the next contribution an instruction architecture audit and redesign.**

We have established that the agents possess powerful tools. We have yet to establish that our complete guidance teaches them to use those tools like excellent engineers.

That is where I would concentrate our effort before another qualification attempt.