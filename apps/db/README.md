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

## Required-check migration intent (#821)

The accepted next setup contribution is to compose Coordination's exported
`requiredCheckMigration` (`coordination/required-check-contribution`) into
the existing shared migration sequence in [the DB public entry](src/index.ts).
Both `databaseSetupPlugin` migration and `verifyPlatformDatabase` must consume
that same contribution. Preserve every existing migration's identity and relative
order; do not copy or redefine Coordination's SQL. The schema and contribution
semantics belong to [Coordination](../../packages/coordination/contract.md#required-check-contribution-on-the-original-receipt).

For operators, use the existing `migrate` action with the designated setup
account before starting runtime services. [Migration verification](src/migrations.ts)
must refuse a missing contribution or mismatched SQL digest; repeated setup must
recognize the unchanged applied identity. Retain the exact diagnostic and keep
runtime services stopped while readiness is unresolved. Setup authority and
[runtime role grants](src/runtime-roles.ts) remain separate. This contribution
does not change import rehearsal, cutover, backup or restore procedures.

Before correction, retain a public registration regression that reaches the
omitted migration. Then demonstrate missing-migration refusal, successful setup
and repeat recognition with immutable identity checks. Record the exact candidate,
resolved checks, complete output and exits for the handoff to Coordination.
An isolated controlled PostgreSQL observation must be identified separately from
a simulated registration test, setup failure or skipped case.

This section records intent before implementation; it is not evidence of an
installed migration. Registration and readiness evidence alone establish neither
Coordination worker-loss recovery nor managed fixture execution. Coordination's
behavioral proof and independent review remain required. Preserve
`disposable-postgresql: false`, `network: false` and the captured bindings;
this contribution grants no fixture execution authority.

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
