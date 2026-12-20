# Database plugin contract

Stage: **proposed**. The [interface registry](../../docs/interface/registry.yaml)
records contract authority. The [Database component](../../.arc/architecture/components/database.yaml)
defines the captured ownership and verification commands.

Database owns analytical view migrations. The DB app provisions restricted
read-only access to approved relations and functions. Enforce project and
activity scope independently of submitted SQL. Agent queries have no access
to application credentials or privileges to mutate records or grant authority.

## Ownership and public service

When the approved transfer activates, Database owns the canonical ArcNexus
PostgreSQL migration SQL, ordered series, ledger bootstrap, migration engine and
migration compatibility evidence. The public Cordis entry binds the service to
the caller's PostgreSQL connection and exposes typed asynchronous operations to
apply and verify the canonical series. The service selects the series for both
operations. Database owns future migration registration and ordering. Each
applied entry keeps its ID, position, exact evaluated UTF-8 SQL and SHA-256
identity, including whitespace and interpolated values.

The [DB app](../../apps/db/README.md) composes Database for setup and readiness
and retains deployment role provisioning, cutover, import rehearsal, runtime
adoption and archive operations. Its `verifyPlatformDatabase` facade continues
to propagate readiness failures to API, MCP, Host and archive verification.
The existing setup path remains active through the DB app switch. After the
switch builds across consumers, retire the superseded definitions. Where a
verified consumer still needs an existing migration export, re-export the
canonical definition and identify that consumer in evidence.

Model stewards own domain records, ordinary runtime SQL, public model
operations and feature verification. See the [project catalog](../../.arc/architecture/project.yaml)
for their boundaries and the [Coordination contract](../coordination/contract.md)
for journal and workflow rules. SQLite, Redis and external project services
retain their existing ownership.

## Apply and verify

Apply starts a PostgreSQL transaction and acquires the existing transaction-scoped
advisory lock keyed by `hashtext('arcnexus/schema')::bigint`. It executes the
ledger bootstrap under that lock before processing the series. In series order,
it reads `arcnexus_platform.migrations` by ID. A matching digest skips the entry.
A different digest fails with `Previously applied migration changed: <id>`.
For a missing ID, apply executes the exact evaluated SQL and inserts its ID and
SHA-256 digest in the same transaction. Apply commits after the complete series
succeeds and rolls back on failure, including earlier SQL and ledger inserts
from that invocation. Reapplying a fully migrated store preserves the ledger
and retained records.

Verify reads the existing ledger and checks every expected ID and digest against
the canonical series without writing or bootstrapping the store. It fails with
`Platform migration unavailable: <id>` for a missing or mismatched expected
entry. A missing ledger or other PostgreSQL query failure also fails readiness.
Setup uses the deployment's migration privileges. Readiness uses the caller's
existing access.

## Supplier and upgrade obligations

A model steward requests migration work through [Direction](../direction/contract.md#obligations).
Name this contract, the required behavior, the supported predecessor and upgrade
compatibility, and the consumer's public check, acceptance criterion and evidence.
Direction links qualifying accepted Database work or sequences the Database
assignment before its dependent. Database authors, registers and verifies the
migration. The consumer verifies its feature through its public entry against the
upgraded database. For this transfer, DB app composition depends on
`database-migration-compatibility`.

The assembled upgrade check starts with an immutable supported predecessor that
has migrations pending in the candidate. Record its exact commit, install it
through that revision's setup entry and seed distinguishable model records and
an unfinished workflow through public routes. After candidate setup, verify
readiness, the exact retained values and workflow position through those routes,
and ledger parity with the captured manifest. Reapply and compare the ledger and
retained-state signatures again. A candidate series prefix alone is insufficient
predecessor evidence. Where the predecessor requires a drain, honor its rollout
requirements, exercise a supported unfinished position and retain evidence of
refusal for inadmissible state. Preserve the native interface checkpoint case as
historical producer-registration coverage.

## Acceptance scenarios

| ID | Required observation |
| --- | --- |
| `database-migration-baseline` | Before any source or guide edit, including application of this contract, reproducibly evaluate the `apps/db/src/index.ts` series and observe the bootstrap executed by `apps/db/src/migrations.ts` at `fe3a7e235dc3c543aba7773e6be80e802f1a4cbe`. Retain every ordered position, ID, evaluated UTF-8 byte sequence and SHA-256 digest. Record the bootstrap bytes and digest separately and observe its placement after the advisory lock and before the series. Retain the exact command, revision, environment, exit and evidence that capture preceded edits. |
| `database-migration-compatibility` | Database `npm run check` and `npm run build` compile the public service and its types. Database `npm test -- database` on the declared isolated PostgreSQL service compare the complete evaluated series and bootstrap with the retained baseline, exercise fresh apply and read-only verification, confirm that repeat apply preserves the ledger and retained state, and observe digest refusal and rollback of partial work. Retain the executed native cases, service identity, environment and exact exits. |
| DB-1 | The restricted analytical role can read only authorized relations and cannot change records, invoke side effects or access another project, independently of adapter validation. |

These scenarios state the required evidence for the proposed service. A skipped
native case leaves its criterion open.
