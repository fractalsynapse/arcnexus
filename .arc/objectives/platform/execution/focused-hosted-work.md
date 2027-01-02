---
id: db6a25cebd4978e265aaa16443519b7b220e6c2faf1dcbd5ccf8add79b18467a
mapping: mapped
revision: 904fddc8317c3922445a4fd625354ec627711f56
goals:
  - id: focused-hosted-work
    status: active
  - id: database-recovery
    status: active
  - id: recover-steward-checkpoints
    status: active
  - id: qualify-refinement
    status: active
  - id: reviewed-staging-tree
    status: active
  - id: recover-moved-staging
    status: active
  - id: command-parity
    status: active
  - id: trusted-hosts
    status: active
  - id: adopt-architecture
    status: active
---

# Human objective

## Exact submission

```text
Let maintainers deliver a focused ArcNexus feature while continuous refinement still has work to do. Independent hosted Plan, Architect, Run, and Refine work should keep separate receipts, captured inputs, workspaces, and fenced writers. Give ready focused work and its prerequisites precedence over background refinement when a worker is available, while preserving the existing production-outage priority. A background run that gives up a worker should retain its exact cursor and resume without replaying completed work. Make priority and the reason a run is waiting visible on the existing receipt surfaces. Verify isolation during an approval wait, worker loss, and competing claims, and verify that concurrent deliveries targeting staging still use the guarded publication path and refresh affected evidence when the base moves. Demonstrate, on the deployed managed staging provider through MCP, that a focused feature completes before an unfinished background refinement receipt and that refinement then resumes.
```

## Clarification

```text
Should this objective proceed as a hosted-only architecture amendment that removes project-exclusive admission for independent Plan, Architect, inventory Run and Refine invocations, while preserving standalone SQLite sequencing and sequential children within each run?
```

### Exact human answer

```text
Proceed with the hosted-only amendment; preserve standalone SQLite sequencing and each run’s sequential children. This records the scope in the architect’s submitted implementation plan. Preserve one fenced writer per execution, the guarded shared staging publication path, and existing production-outage priority. Present exact objective changes and all protected contract changes through their normal human review gates.
```

## Planner interpretation

The architect's 2026-12-27 amendment supersedes the original sequential-child restriction for independent milestones inside hosted Runs. Keep activities sequential within each milestone, preserve dependent goal order and keep standalone SQLite sequencing. Coordination owns its migration and continuity proof. Demonstrate supplier return separately on a genuine cross-owner dependency. Keep cross-receipt priority in #809 and exact contract changes with Architect. The original submission and answer above are historical evidence. It does not approve unseen protected bytes. Existing recovery and delivery goals remain applicable. No applicable verified execution observations were established in this assessment.

- Source · [packages/coordination/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/contract.md)

```text
Plan, Architect, inventory Run and refinement reserve the exclusive
lane from admission through completion, including approval waits and sequential
children.
```

- Source · [packages/coordination/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/contract.md)

```text
| CO-21 | Refinement, phase and task sessions retain the project-exclusive reservation through phase transitions and approval waits. A competing invocation is refused while the reservation exists and a finished child cannot release it. |
```

- Source · [packages/coordination/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/contract.md)

```text
| CO-26 | Distinct admitted hosted tasks may hold different execution leases at the same time. Competing claims on the same execution yield one writer. A stale writer cannot continue and its recovery preserves sibling executions. |
```

- Source · [packages/execution/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/execution/contract.md)

```text
| EX-7 | Two activations in one project cannot overlap; the second is refused while the first holds the lane. |
```

- Source · [packages/execution/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/execution/contract.md)

```text
Preserve native
confinement and one fenced writer per execution. Concurrent tasks use isolated worktrees, process trees, writable runtime paths and provider sessions.
```

- Source · [packages/coordination/src/postgres/workflow-requests.ts](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/src/postgres/workflow-requests.ts)

```text
      `SELECT NOT EXISTS (SELECT 1 FROM ${store}
        WHERE project=$1 AND state<>'finished' AND logical_task IS NULL)
```

- Source · [packages/coordination/src/postgres/workflow-requests.ts](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/src/postgres/workflow-requests.ts)

```text
      `SELECT id,revision,state,logical_task IS NOT NULL AS parallel FROM ${store}
       WHERE project=$1 AND NOT documentation_only AND state IN ('queued','running')
       ORDER BY ordinal`,
```

- Source · [packages/coordination/src/postgres/workflow-requests.ts](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/src/postgres/workflow-requests.ts)

```text
         ORDER BY ordinal LIMIT 1 FOR UPDATE SKIP LOCKED
```

- Source · [packages/coordination/tests/unit/cycle-admission.test.ts](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/tests/unit/cycle-admission.test.ts)

```text
test('an interrupted approval retains the exact logical cycle and proposal bytes', (t) => {
```

- Source · [packages/coordination/src/postgres/staging-integration.ts](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/coordination/src/postgres/staging-integration.ts)

```text
/** Wait for the staging fence without blocking the execution journal or sibling tasks. */
```

- Source · [packages/delivery/contract.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/packages/delivery/contract.md)

```text
| DE-18 | Two candidates prepared from the same staging head cannot both publish against that head. After the first integrates, the second retains its work and review records and must present refreshed affected checks and an applicable independent verdict for the new staging target. A lost merge response creates no duplicate effect. |
```

- Source · [docs/interface/README.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/docs/interface/README.md)

```text
The
architect alone accepts, changes or supersedes a lock.
```

- Source · [docs/charter.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/docs/charter.md)

```text
The architect owns purpose, boundaries, and accepted interfaces.
```

- Source · [docs/dev.md](https://github.com/fractalsynapse/arcnexus/blob/904fddc8317c3922445a4fd625354ec627711f56/docs/dev.md)

```text
The existing journal retains approval pauses and phase
positions; each new round incorporates prior results. These commands are target
capabilities until their contract scenarios and live qualification are verified.
```
