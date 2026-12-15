# Isolated PostgreSQL archives

Use the [gateway review stack](../api/README.md) and a dedicated database.
Stop API, MCP and project Hosts before capturing the database and its
matching Host storage snapshots. Keep the original project, worktree and
artifact mount paths in the Host snapshot. Keep provider credentials and
runtime secret files separate.

The DB CLI uses `backup <archive-directory> <host-snapshot-id>` and
`restore <archive-directory> <host-snapshot-id>`. Run it with
`ARC_ISOLATED_REVIEW=1`, `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`,
and `ARC_DB_PASSWORD_FILE` for the setup account. Use a new archive directory.
The database must be quiescent. Pending approval can be included in the archive.

Use the [DB maintenance image](Dockerfile) with the trusted platform image
from the same build. Mount the parent of the archive directory writable for
backup and read-only for restore. PostgreSQL's own archive tools run inside
this image. See [PostgreSQL dump](https://www.postgresql.org/docs/18/app-pgdump.html)
and [PostgreSQL restore](https://www.postgresql.org/docs/18/app-pgrestore.html).

Restore into a newly created empty database using the same snapshot ID.
Restore validates the archive checksum and the platform migration series.
Use a trusted archive from your own deployment. Run `migrate` with the
deployment's own secret files to grant runtime roles. Restore the matching
Host snapshots at their original mount paths before starting the gateways
or restarting Hosts. The snapshot ID checks the intended pairing. Preserve
the separate Host snapshots together with the database archive.

## Adopt a Host image before Plan publication

Use the database setup account to migrate, then run
`adopt-plan-runtime <verified-checkout> <approval.json>` on the DB CLI.
This applies to a finished, failed Plan with retained guide edits and no
publication attempt. The command checks current staging and keeps the original
receipt, answers, and evidence. It records the old and new image identities
and the operator's approval together. Then use ordinary Retry on that receipt.

Provide the exact `receipt`, `version`, `execution`, `revision`, and
`operator` from the deployment. Set `previous` and `replacement` to their
full `{ image, base }` digests and record the human decision in
`approval: { by, statement }`. Inspect the replacement image and configure
the trusted launcher to offer those same digests before retrying. Use a
checkout that can read its staging ref. Retire any cleanly stopped worker
container for that receipt so the launcher can provision the replacement.
Keep its checkout and evidence mounts. A changed baseline, open gate, or
possible external write requires separate reconciliation.

## Recover Architect after a verified landing

Use `adopt-architect-runtime <verified-checkout> <approval.json>` when the
Architect delivery landed and the receipt stopped during reconciliation.
Use the same runtime approval fields as Plan, keeping the original receipt
revision. Include `landing` with the verified `commit`, `tree` and `target`
branch. The operator must confirm the actual replacement image and record
the decision. The setup command checks the current staging head, the
delivery child's confirmation and verification, and the absence of active
writers or pending publication effects. Adoption records the change and
leaves the receipt stopped. Configure the Launcher for the replacement,
then Retry the same receipt. Its original approval still governs the exact
guide content. A new edit requires a new approval.

## Isolated predecessor checks

Use `databasePredecessorPlugin(client)` from the DB app on an empty disposable
database. The Launcher supplies the verified read-only predecessor build through
`ARC_TEST_PREDECESSOR`. The plugin initializes and verifies that version and
retains the intake ledger and build identity in `context.databasePredecessor`.
Keep the same connection for public seed operations and subsequent candidate
setup. The caller owns cleanup. Missing provenance or an existing ledger is an
error. Ordinary candidate-only checks can use `databaseSetupPlugin` directly.
