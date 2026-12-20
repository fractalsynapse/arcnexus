# PostgreSQL migration ownership

The approved transfer places the canonical PostgreSQL SQL, ordered series,
ledger bootstrap and migration engine behind Database's public Cordis service.
The [Database contract](contract.md) defines apply and read-only verification,
including the advisory lock, ledger digest checks and rollback. The existing
setup and readiness paths serve deployment callers through the DB app switch.
The DB app retains deployment role provisioning and its operator procedures.
See the [DB app guide](../../apps/db/README.md) and the
[Coordination contract](../coordination/contract.md) for journal and workflow rules.

## Accepted baseline

For `database-migration-baseline`, the architect accepted the operator's
pre-write capture in the retained `10-4-clarification.json`. Find it in the
evidence bundle for task
`ce81f426b0485acc3a24c8069d79ecb8d66e7aaaa3c85694c6c9b7fcac76b5a9`.
The capture ran at `2026-12-06T14:53:58Z`. That bundle's
`8-1-run-timeline.jsonl` records approval of proposal
`9e750bf26f2196403ecb3f2bd961e75c328d99338f2d345e618d0e312eae27ff`
from receipt `8-2-clarification.json` at sequence 26826, the contract write
at sequence 26827 (`2026-12-06T14:54:44.166Z`), and checkpoint
`39827b05c4b6c4715952af9fa0045a9795cf305c` at sequence 26829. Continue
under the original approval and sequencing requirement on the same receipt.

The operator verified that baseline revision
`fe3a7e235dc3c543aba7773e6be80e802f1a4cbe` differed from the packaged
`d436b496` build only in the project catalog and Database component
declaration, so the executed migration inputs were byte-identical.
The capture used platform image
`sha256:e66d79024cc7cf231c0c59e5bad87c52c23d39a9877d4a139ea8290123d9cacc`
and Node `v22.23.5`, ran without network access, and exited 0.
The query recorder invoked the built DB app's `databaseSetupPlugin` with
`modelMigrations` and observed `BEGIN`, the transaction-scoped advisory lock,
the ledger bootstrap, each ordered lookup, SQL execution and digest insert,
and `COMMIT`. The operator also read the isolated PostgreSQL ledger and
observed matching IDs and digests for all 24 entries.

The full `complete-original-series.json` in the operator's retained
`control/database-migration-baseline/` directory contains the exact capture
command and complete evaluated UTF-8 SQL. Its SHA-256 is
`e5e8d5803b4559ff8528f946f8b008b60c5514080e965a9169fc11c0fa992b59`.
The separately observed bootstrap is 181 bytes with SHA-256
`44eb86e7c7b8229961d4bcd449ef4b2becf5d1a61987f1170ccb331663a81fbf`.
The clarification records every position, ID, byte length and digest and gives
the full operator artifact path. After the composition switch, the DB app setup
delegates to Database, so recording its SQL observes the candidate again.
Compare the candidate's ordered SQL and bootstrap placement to the immutable
capture using the retained [fingerprint assertions](tests/baseline.ts).

## Historical migration fixture

The proposed test-only Cordis entry in [Database's public module](src/index.ts)
is `databaseMigrationFixturePlugin(connection)`. On an isolated PostgreSQL
connection, it provides `context.databaseMigrationFixture` with these operations
and inputs.

- `applyBefore(id)` installs the canonical prefix ending before the named
  migration. The DB app needs the prefixes before hosted parallel coordination
  and native merge receipt. An unknown ID fails before setup begins.
- `nativeMergeReceiptMigration` provides the canonical ID and SQL for the
  historical producer preflight and registration cases. `migrations` provides
  the read-only ordered entries for expected-ledger comparisons.
- `apply(entries)` applies explicit fixture entries. The malformed-input case
  copies the native merge receipt entry and supplies `SELECT $;` as its SQL.
  PostgreSQL must refuse it with `42601`. Check that the ledger and affected schema
  retain their pre-call state after rollback.

Fixture apply uses the same ledger bootstrap, advisory lock and transaction as
canonical apply. Deployment setup and readiness continue to select the full
canonical series through `databasePlugin(connection)`.

Direction sequences `database-historical-migration-fixture` before the paused
DB app assignment and retains the accepted `database-migration-compatibility`
supplier result. Database native checks exercise both prefixes, native merge
receipt registration and malformed-input rollback. The DB app's native
interface-checkpoint and parallel-coordination suites exercise the consumer's
registration, refusal, restart and replay paths. The separate assembled upgrade
uses immutable predecessor `3eed5ab07c38432fa188bbd28cdd30c0b4aad211` from retained
`14-4-clarification.json`, with a distinguishable UI preference and a waiting
workflow gate.

## Isolated PostgreSQL test fixture

The proposed Database-owned Cordis test boundary gives integration tests a fresh,
empty database on the provider-managed PostgreSQL service configured by
`ARC_TEST_DATABASE_URL`. It provides a primary connection and supports peer
connections to the same database. Tests can register cleanup for additional
connections opened by their consumers. Teardown closes registered connections
before dropping the database, including when the test fails.

Callers apply migrations explicitly. Database compatibility tests use the
canonical apply and verify operations for fresh setup and the historical fixture
for a migration prefix. DB app tests can run their own setup and readiness
facades against the allocated database. Capacity can open a peer to exercise
concurrent operations against the same records. Consumer adoption goes through
Direction under the respective owners.

To verify the new lifecycle on PostgreSQL, observe an empty database, confirm
primary and peer connections share it, and confirm that teardown closes
registered connections and drops the database.

## Compatibility and consumer evidence

The [Database compatibility suite](tests/integration/migration-compatibility.test.ts)
exercises Database's public Cordis entries against isolated PostgreSQL. Its
[pre-write fingerprints](tests/baseline.ts) come from the original manifest
described above and remain independent of the fixture and candidate series.

For the `database-migration-proof-public-boundary` supplier contribution, retain
the corrected source and import inventory and a native `owner-tests` run with
zero skips for Architecture's assembled review.

`database-migration-compatibility` supplies the DB app composition milestone.
Compile the Database service and use the
[declared Database checks](../../.arc/architecture/components/database.yaml)
to compare all 24 ordered entries and the separate bootstrap, including
interpolated SQL. On isolated PostgreSQL, demonstrate fresh apply, read-only
verification, repeated apply with identical ledger and retained state, and
digest refusal that rolls back earlier work from the same invocation. The
operator capture establishes the original series and chronology. Candidate
observations come from the declared checks.

For the assembled DB app check, pin and record a supported predecessor commit
with migrations pending in the candidate. Install it through its own setup entry
and seed distinguishable model records and a supported unfinished workflow
through their public routes. After candidate setup, exercise the DB app's
`verifyPlatformDatabase` readiness facade and use the same public routes to
verify exact retained values and workflow position. Compare the ledger and
retained-state signatures again after repeat apply. Follow the predecessor's
rollout requirements and retain refusal evidence for inadmissible state where
a drain is required. Independent review and staging verification remain required.

Model stewards request migration work through
[Direction](../direction/contract.md#obligations) using the
[contract's supplier and upgrade obligations](contract.md#supplier-and-upgrade-obligations).
The request names the observable change, supported predecessor, public
consumer check, criterion and evidence. Direction links qualifying Database
work or sequences the Database assignment before the consumer.
