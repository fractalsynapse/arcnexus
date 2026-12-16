I think you've identified one of the most important remaining differences between ArcNexus and how I work in this conversation.

**The ability to investigate a problem efficiently is just as important as the ability to solve it.** We have invested heavily in standardizing how ArcNexus agents work, but considerably less in making them effective investigators.

I went back through the actual tool calls from our six most recent unguided Architect assessments and examined the implementation of the repository and history operations.

The results are revealing.

# 1. How significant is this problem?

Here is what Architect actually retrieved across the two experiments.

| Information retrieval | Previous three runs | Latest three runs |
|---|---:|---:|
| Direct file reads | 19 | 63 |
| File contents retrieved | 69 KB | 461 KB |
| Repository search results | 402 KB | 198 KB |
| Historical observations | 527 KB | 360 KB |
| Architectural findings | 153 KB | 318 KB |
| Total tool response data | 1.53 MB | 1.90 MB |
| Total tool calls | 91 | 184 |
| Accepted improvements | 9 | 7 |

Direct file retrieval increased **569%**.

The latest Architect assessments read approximately:

- 72 KB of the shared agent operating protocol.
- 41 KB of the Architecture contract.
- 23 KB of the Database component specification.
- 21 KB of the Direction contract.
- 21 KB of the Systems Engineer role.
- 21 KB of the Execution contract.

Only one direct file read repeated an identical path within the same assessment. That is important because it means caching repeated file requests alone will accomplish very little.

The problem is that Architect frequently needs a small piece of information from a large document and retrieves the document to get it.

Eighteen of those file reads concerned paths that had already appeared in repository search results during the same assessment. Some of those follow-up reads were probably justified, but we should investigate why the search results were insufficient.

These measurements establish a substantial retrieval cost. They don't establish exactly how much of that cost we can eliminate yet.

# 2. How I actually investigate a project

When you ask me to investigate something, I generally follow a process of progressively narrowing the information I retrieve.

Consider the question you just asked.

I needed to determine whether stewards could search repository contents efficiently, whether they could retrieve partial files, and what they actually retrieved during our experiments.

I didn't need to read the entire Architecture, Execution, Coordination and Data implementations.

Instead, I performed several targeted investigations.

### A. Discover where the relevant implementation lives

Conceptually, I use commands such as:

```bash
rg -n 'readToolFile|capturedToolFile|queryRepository' packages
```

This tells me which files and functions are relevant before I read their contents.

### B. Inspect specific portions of source

Once I know what I am looking for, I can retrieve just the relevant implementation.

```bash
sed -n '65,99p' packages/architecture/src/repository-query.ts
```

Or retrieve a particular declaration with surrounding context.

```bash
rg -A 15 'function matchingText' packages/architecture/src
```

### C. Ask structural questions

For example, I wanted to know which component activities had access to repository search.

I used a short, disposable script to parse the component specifications, group activities by their declared operations and count the results.

I received the following information without having to put every component specification into my model context.

| Activity | Components | `read-file` | `project-history` |
|---|---:|---:|---:|
| Documentation | 30 | 30 | 0 |
| Testing | 30 | 30 | 0 |
| Implementation | 30 | 30 | 0 |
| Review | 30 | 30 | 0 |
| Reflection | 30 | 30 | 2 |

**This is a particularly important discovery.**

The repository search capabilities we have been improving for Architect are exposed through `project-history`. Ordinary engineering activities do not have that operation in their component specifications.

They have considerably fewer discovery capabilities than Architect does.

### D. Process historical data programmatically

For the investigation you requested, I also ran a disposable script over all six assessment transcripts.

That script:

1. Selected completed MCP operations.
2. Identified the operation and its arguments.
3. Measured the returned content.
4. Grouped the results by operation.
5. Counted repeated file accesses.
6. Compared the two experimental treatments.

The computer processed the underlying transcripts. I received the resulting measurements.

I didn't need to personally consume and reason over every line of six transcripts.

**This is probably the most significant capability that separates my working environment from theirs.**

I can use computation to decide what information deserves my attention.

# 3. What ArcNexus currently provides

ArcNexus already has a useful foundation for this.

The relevant implementations include:

- [File retrieval](https://github.com/fractalsynapse/arcnexus/blob/5e6a1419/packages/execution/src/tool-files.ts)
- [Repository queries](https://github.com/fractalsynapse/arcnexus/blob/5e6a1419/packages/architecture/src/repository-query.ts)
- [Repository query schemas](https://github.com/fractalsynapse/arcnexus/blob/5e6a1419/packages/architecture/src/repository-selection.ts)
- [Historical query schemas](https://github.com/fractalsynapse/arcnexus/blob/5e6a1419/packages/architecture/src/history-selection.ts)
- [Activity tool dispatch](https://github.com/fractalsynapse/arcnexus/blob/5e6a1419/packages/execution/src/activation-tools.ts)

Here is how the current capabilities compare with my environment.

| Capability | My environment | ArcNexus today |
|---|---|---|
| Read an entire file | Yes | Yes |
| Read a specific line range | Yes | No |
| Read from an offset | Yes | Yes |
| List one directory | Yes | Yes |
| Search recursively for paths | Yes | Architect-accessible |
| Search literal text | Yes | Architect-accessible |
| Search using regular expressions | Yes | No general operation |
| Retrieve matching lines | Yes | Architect-accessible |
| Retrieve surrounding lines | Yes | No general operation |
| Retrieve matching paragraphs | Yes | Architect-accessible |
| Locate a TypeScript declaration | Yes | Indirectly |
| Find references to a symbol | Yes | Indirectly |
| Retrieve a specific YAML property | Yes | Limited to existing projections |
| Compare arbitrary file revisions | Yes | Limited |
| Group and aggregate results | Yes | Predetermined projections |
| Select nested observation fields | Yes | Top-level field only |
| Write an ad hoc analytical script | Yes | No |
| Combine independent searches | Yes | Partially |

Even the current `read-file` implementation is worth examining.

```typescript
return {
  path,
  sha256: createHash('sha256').update(text).digest('hex'),
  text: text.slice(offset),
};
```

An agent can specify where reading begins. It cannot specify where reading ends.

Consequently, an agent interested in lines 200–220 of a 1,000-line document can still receive hundreds of irrelevant lines.

The existing repository search is better, but fundamentally operates on literal terms, matching lines and paragraphs.

That is substantially less expressive than what I have available.

# 4. What I would build

I would introduce a general-purpose **ArcNexus investigation capability** that is available to every appropriate component activity.

I would build it on the existing Data SDK and repository operations, preserving the existing ownership and provider architecture.

The important design decision is that agents should be able to **compose their own investigation**, including questions we did not anticipate when building ArcNexus.

```text
                  Component steward
                          │
                  Activity operations
                          │
                Investigation interface
                          │
           ┌──────────────┴──────────────┐
           │                             │
    Repository SDK                   Data SDK
           │                             │
    Captured Git source             Project history
    Candidate workspace             Execution evidence
    Architecture records            Steward proposals
    Specifications                  Measurements
           │                             │
           └──────────────┬──────────────┘
                          │
                Search and transform
                          │
                Selected information
```

I would provide five capabilities.

## Capability A — Precise file reading

Extend the existing `read-file` operation.

Allow agents to request:

- Line ranges.
- Multiple noncontiguous line ranges.
- Named Markdown sections.
- Individual YAML and JSON properties.
- Named TypeScript declarations.
- Matching text with surrounding context.
- Entire files when appropriate.

For example, Architect could request:

```json
{
  "path": ".arc/architecture/components/database.yaml",
  "select": [
    "activityFlow.sequences",
    "activities.testing.verification",
    "activities.implementation.verification"
  ]
}
```

Or an implementation steward could request:

```json
{
  "path": "packages/execution/src/tool-files.ts",
  "lines": [
    [12, 32],
    [55, 72]
  ]
}
```

Every result would retain its file identity, revision, digest and precise source location.

This also complements checked edits because the agent can retrieve the exact preimage it intends to replace.

Selection would be controlled by the requesting agent. There would be no arbitrary retrieval caps or silent truncation.

## Capability B — General repository search

I would expose a dedicated repository search operation independently of access to historical project data.

Every steward doing engineering work should have access to it.

It should provide the useful discovery functionality of tools such as `rg`, `git grep`, `git diff` and directory traversal.

For example:

```json
{
  "paths": [
    "packages/coordination",
    "packages/workflow"
  ],
  "include": ["**/*.ts"],
  "pattern": "requestSupplier|supplierReply",
  "mode": "regex",
  "context": {
    "before": 2,
    "after": 4
  }
}
```

The steward should be able to select the output form.

- Matching file names.
- Number of occurrences.
- Matching lines.
- Surrounding source.
- Entire matching declarations.
- Grouped matches by component or file.

It should support both the captured repository and the current candidate workspace, according to the activity's existing authority.

This last distinction is essential. Engineers need to investigate the code they are actively changing. Architect needs to understand the captured project it is assessing.

## Capability C — Structural source discovery

This is one of the opportunities I think ArcNexus is especially well positioned to exploit.

ArcNexus already understands the project's components, roles, operations, standards and ownership.

It should allow a steward to ask questions such as:

- Which activities use this role?
- Which activities receive this standard?
- Which components grant this operation?
- Which activities omit an operation required by their instructions?
- Which contribution sequences skip Testing?
- Which components own files importing this public interface?
- Which public methods call this function?
- Which tests exercise this operation?
- Which component instructions duplicate a shared standard?

Some of this already exists.

I would unify it into a coherent repository query interface and add language-specific analysis through plugins.

For our TypeScript project, we can use the TypeScript compiler API or an existing source index to resolve declarations, references and dependencies.

Other projects could supply their own language plugins.

That keeps ArcNexus useful for projects that aren't written in TypeScript.

## Capability D — Composable API queries

This is where I would substantially expand the Data SDK.

We have been implementing projections for questions we already know we want to answer.

That has been useful, but it requires us to anticipate the questions Architect might ask.

I would give it a composable query interface over the existing project-scoped data.

For example, Architect could request something like this:

```json
{
  "from": "activityExecutions",
  "where": {
    "component": "database",
    "activity": "implementation"
  },
  "groupBy": [
    "contribution",
    "model"
  ],
  "select": {
    "executions": "count",
    "elapsed": "sum(elapsedMs)",
    "uncached": "sum(uncachedInputTokens)",
    "verification": "sum(verificationMs)",
    "successful": "countIf(accepted)"
  },
  "orderBy": [
    "elapsed desc"
  ]
}
```

This is an illustrative interface, not an existing supported query.

The important capabilities would be:

- Filtering.
- Selecting nested fields.
- Grouping.
- Sorting.
- Aggregating.
- Comparing.
- Joining related records.
- Searching text.
- Calculating derived measurements.
- Retrieving the original evidence behind a computed result.

The database performs the work. The agent receives the answer it asked for.

We retain the existing project-scoped API permissions and avoid giving agents direct database access.

The predetermined projections we have already built would remain useful as convenient, reusable queries.

## Capability E — Agent-authored analytical scripts

**This is the capability I would most seriously consider adding.**

You are absolutely right that I frequently write inline scripts.

There are too many possible combinations of questions to anticipate every operation that could be useful to a steward.

For example, imagine Architect wants to determine which activities receive significantly different instructions even though they share identical operations, verification requirements and execution profiles.

Today, it would have to:

1. Retrieve the activity inventory.
2. Identify the relevant activities.
3. Retrieve their specifications.
4. Retrieve their roles and applicable standards.
5. Compare those records in its model context.
6. Identify meaningful differences.

With an analytical scripting operation, it could express the investigation directly.

For example, an illustrative TypeScript script might look like:

```typescript
const activities = await architecture.activities();

const groups = groupBy(activities, activity =>
  JSON.stringify({
    role: activity.role,
    profile: activity.profile,
    operations: activity.operations,
    verification: activity.verification
  })
);

return groups
  .filter(group => group.length > 1)
  .map(group => ({
    activities: group.map(activity => activity.id),
    differences: compareInstructions(group)
  }));
```

The model would receive the differences.

It wouldn't have to ingest every activity and perform the mechanical grouping itself.

I would make this an ephemeral analysis operation with access to the authorized Repository SDK and Data SDK. It could execute through the existing capacity provider using a disposable runtime.

The script could calculate, transform, compare and select information. Its execution would remain attributable to the requesting activity.

The analysis operation would have no independent authority to modify the project, approve changes, execute engineering assignments or publish anything.

We already have separate operations for those responsibilities.

# 5. Should we just give stewards Bash?

I think we should revisit our original assumptions here.

I would give engineering stewards substantially better command-line access within their isolated activity environments.

However, I would distinguish three kinds of work.

| Work | Recommended mechanism |
|---|---|
| Routine source discovery | Repository search and precise reading |
| Custom investigation and data analysis | Ephemeral analytical scripts |
| Building, testing and managing services | Existing declared execution and Compose operations |

An engineering steward could benefit from an operation that provides familiar investigative utilities such as:

```bash
rg
git diff
git grep
git log
git show
sed
awk
jq
sort
uniq
wc
```

We should evaluate whether the actual Codex harness performs better with familiar command-line tools than it does with custom MCP operation schemas.

My expectation is that it probably will for many engineering investigations. Models encounter these utilities extensively during training.

There would also be value in exposing the same functionality through an ArcNexus CLI inside the worker.

For example:

```bash
arcnexus data query ...
arcnexus source search ...
arcnexus source references ...
arcnexus architecture inspect ...
```

That would let agents compose repository and API investigations with familiar shell tools.

The underlying implementation should remain shared between the CLI, MCP, API and SDK.

# 6. How I would simplify the architecture

One of my concerns with our current direction is that every time we discover an expensive investigation, we add another specialized operation.

Eventually, we could have hundreds of operations, each with its own schema, documentation and instructions.

That creates another context problem.

I would aim for a small set of reusable capabilities.

| Operation | Responsibility |
|---|---|
| `read-file` | Retrieve exact source selections |
| `search-repository` | Discover files, text, declarations and references |
| `query-data` | Search and aggregate project records |
| `analyze` | Execute custom analytical transformations |
| `checked-edit` | Apply authorized changes |
| Existing verification operations | Execute authoritative checks |

The existing history operations can become reusable query definitions and conveniences over the Data SDK.

We should preserve existing functionality during the transition and consolidate duplicated implementation as the new capabilities prove themselves.

I would also make the repository and data catalogs discoverable on demand so we don't insert every possible query and example into every activation.

# 7. How this supports smaller models

This directly supports your original economic vision.

A smaller model should not have to consume an enormous repository context to answer a straightforward question.

| Responsibility | Potential model | Supporting capability |
|---|---|---|
| Architectural diagnosis | Astra or Sol | Aggregated historical evidence and structural comparisons |
| Engineering strategy | Sol | Dependency and contribution economics |
| Implementation | Sol or Terra | Precise source discovery and execution |
| Testing | Terra or Luna | Relevant declarations, assertions and diagnostics |
| Documentation | Luna or Terra | Selected interfaces and changed behavior |
| Reflection | Luna | Contribution-specific measurements and evidence |

The more mechanical investigation we can delegate to ordinary computation, the less reasoning capacity we need to spend reconstructing information.

We still need to measure which models perform each responsibility adequately.

# 8. What I recommend implementing next

I would prioritize this work ahead of further Architect instruction tuning.

| Phase | Improvement | Priority |
|---|---|---|
| 1 | Precise file selection and general repository search for all appropriate stewards | Critical |
| 2 | Composable Data SDK queries and nested evidence selection | Critical |
| 3 | Ephemeral agent-authored analytical scripts | Critical |
| 4 | Structural source analysis and language plugins | High |
| 5 | Command-line investigation experiment | High |
| 6 | Consolidate redundant operations and instructions | High |

### First experiment

Before spending more inference, replay the actual retrieval workloads from the six previous Architect assessments.

Measure whether the new interfaces can answer their underlying questions with:

- Less returned information.
- Fewer operations.
- Fewer successive inference turns.
- Complete original source references.
- Equivalent or better evidence.

Then repeat the three unguided Architect assessments under the same frozen conditions.

I would retain the original experimental targets.

| Metric | Current | Target |
|---|---:|---:|
| Accepted findings per assessment | 2.33 | ≥5 |
| Acceptance rate | 87.5% | ≥80% |
| Seconds per accepted finding | 65.43 | ≤30 |
| Uncached input per accepted finding | 34,853 | ≤12,000 |
| Lost obligations | 0 | 0 |

# My overall assessment

I think we have spent too much time teaching agents to work efficiently inside an environment that makes efficient investigation unnecessarily difficult.

We have been trying to solve part of a tooling problem through increasingly elaborate instructions.

The latest experiment demonstrates that Architect can exercise good judgment when it has the information it needs. The quality improvement is real enough to warrant preserving. The expense of obtaining and processing that information remains unacceptable.

**I would make ArcNexus information retrieval and agent-authored investigation the next major development priority.**

And I would extend this to every component steward. The fact that ordinary implementation and testing activities currently lack even the repository search capabilities available to Architect could explain a meaningful portion of our poor engineering performance as well.

We should give these models the same ability to investigate, calculate, compare and narrow their attention that I use when working directly on your projects.
