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

## Required-check migration composition

The accepted #821 contribution, recovered through #831, registers
`requiredCheckMigration` from [Coordination's public entry](../../packages/coordination/src/index.ts)
in the [canonical DB composition](src/index.ts). Coordination owns the schema
and [required-check persistence rules](../../packages/coordination/contract.md#required-check-contribution-on-the-original-receipt).
DB setup and `verifyPlatformDatabase` must use the same migration series.
Preserve historical migration SQL, applied digests, receipts and journal records;
missing historical check outcomes must not become successful contributions.

The composition and its ledger regression were recovered from checkpoint
`7e42a190026b2abcf50acdb5563c50213b164596`; the retained owner-scoped handoff
identifies source blob `7cdb61c8f893d7ef71a1e39253ba807bc6d816fd` and regression
blob `ec258cd372274dc9044c364282d1e6361b1c2d9f`. The regression exercises the
public Cordis setup and readiness paths with a simulated migration ledger,
including repeat recognition and missing or altered identity refusal. It does
not execute PostgreSQL SQL. Dedicated-database verification of runtime schema,
historical schema and receipt preservation remains pending. A
missing or changed migration identity must remain a diagnostic; preserve the
source and retain the diagnostic while keeping runtime services stopped until
readiness is established. Do not repair migration history by rewriting its ledger.

This source recovery does not authorize a live database migration. An isolated
pass establishes migration consistency for its tested candidate, not resumed
workflow qualification or production activation. Required-check fixture bindings
remain disabled; their activation requires a separate architecture decision.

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
