# PostgreSQL maintenance

## PostgreSQL setup and readiness

Run `migrate` against the intended PostgreSQL deployment with the setup
account and trusted deployment secret files. The DB CLI reports
`Database migrations verified` after migration and runtime role provisioning
succeed. Before admitting work, API, MCP and Host use the DB app's read-only
readiness check with their own runtime access. Keep services stopped if
readiness fails and retain the exact diagnostic.

The approved ownership transfer routes setup and readiness through the
[Database migration service](../../packages/database/contract.md). Its contract
defines the canonical series, replay and digest refusal. The DB app retains
the operator commands and deployment role provisioning.

For journal migration, identify the source project and SQLite journal storage
and the intended PostgreSQL deployment. Use the
[isolated import commands](../api/README.md) to rehearse the copy and verify
retained observations and registered evidence. Preserve the SQLite source and
record the exact diagnostic if verification fails. Quiesce the SQLite writer
before cutover, which verifies the import and establishes the write fence.
An isolated rehearsal establishes import compatibility. Resuming an unfinished
workflow requires a separate observation through the public workflow routes.
See [Coordination](../../packages/coordination/contract.md) for the journal
and cutover rules.

## Isolated PostgreSQL archives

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
Restore refuses a mismatched snapshot ID or archive checksum and verifies the
restored migration ledger. Preserve the source and retain the exact failure
if restore or verification fails.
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

For an approved delivery stopped before landing, supply the exact proposal
ID in `proposal` and the confirmed work `checkpoint` with `branch` and `head`
instead of `landing`. Staging must still equal the approved baseline. The
same delivery child must have recorded adoption of that proposal at the
acknowledged head. Reject active writers, new edits or publication attempts.
The operator must approve the replacement runtime independently of the guide.

For a guide rejected because the Reviewer could not access delivery evidence,
verify the correction first. Fetch the confirmed work head into the setup checkout.
With explicit operator approval include the rejected Git tree as `reviewTree`
in the pending Architect runtime decision. Setup verifies the work head, tree,
proposal, recorded verdict and inactive publication state. This form atomically
queues the same receipt with the replacement Host. The original rejection remains
in the journal. The Host must assemble the same tree and obtain a fresh independent
verdict. Ordinary Retry cannot reopen a rejected guide.

## Isolated predecessor checks

Use `databasePredecessorPlugin(client)` from the DB app on an empty disposable
database. The Launcher supplies the verified read-only predecessor build through
`ARC_TEST_PREDECESSOR`. The plugin initializes and verifies that version and
retains the intake ledger and build identity in `context.databasePredecessor`.
Keep the same connection for public seed operations and subsequent candidate
setup. The caller owns cleanup. Missing provenance or an existing ledger is an
error. Ordinary candidate-only checks can use `databaseSetupPlugin` directly.

## Recover a waiting task at a confirmed work checkpoint

Use `adopt-task-runtime <verified-checkout> <approval.json>` only after validating
the replacement Host and reconciling the stopped worker. Supply the Plan approval
fields, the exact open question ID as `gate` and the confirmed `checkpoint`
with its `branch` and `head`. Check the captured staging and work refs against
the trusted remote. A changed pin, writer, version, staging effect, unconfirmed
checkpoint or review gate prevents adoption. Adoption changes the runtime pin
and receipt version. It preserves the question, work and original journal.
Configure the matching Launcher image before answering the same question through
the normal operator path. Never substitute an answer for a missing test result.

## Recover a failed task before publication

For a failed task already eligible for activity Retry, use the same approval
and confirmed checkpoint with `"failedTask": true` in place of `gate`.
The setup command verifies the inactive execution, work and staging refs,
runtime and writer state. It changes the pin and version while retaining
the failure. Use ordinary Retry on that receipt after checking the new pin.
A pending approval or publication effect prevents this recovery.

For a local isolated project with checked edits interrupted before activity
confirmation, supply `interruptedContribution` with its exact `node`, `branch`
and `head` and use the retained checkout. The head must descend from the
confirmed task checkpoint. Every later edit must match a committed receipt on
that branch. An applied supplier merge may anchor the chain. This restores
the Host pin only. Retry retains the original deadline and review obligations.

When a watchdog stop races a failed Host deadline, also supply `expiration`
with the exact journal `run`, operator stop `reason`, milestone `node` and
`deadline` in Unix milliseconds. The latest timing event and terminal failure
must agree with the stopped receipt. Changing the pin does not renew the clock.
A fresh isolated trial requires separate authorization for the retained heads.

## Recover a repeated supplier planning hold

Use `blockedRevision` instead of `gate` only after correcting the reason a
Director revision repeated the same validation finding. Copy `requester`,
`owner`, `milestone` and `criterion` from the retained supplier feedback and
`diagnostic` from its plan repair. The setup command matches the original
activation and terminal hold on the same stopped attempt. It fences the
confirmed branch and requeues the same receipt for planning on the approved
replacement Host. It cannot accept a plan or answer a question.

## Recover a supplier stopped before activation

For a stopped task whose latest run blocked before its first model activation
while preparing a linked supplier, use `adopt-task-runtime` with the same
verified checkout, checkpoint, pins and exact human approval described above.
Replace `gate` with `blockedSupplier` containing the recorded `milestone`,
`owner`, `step` and exact `reason`. Reconcile the previous worker and configure
the approved replacement before running the command. Adoption queues that same
receipt in the transaction that records the new pin. The Host must still verify
the producer checkpoint before supplier work. Cancellation, an open gate,
a model hold, changed work or an unresolved publication prevents this recovery.

## Recover a verification hold during catalog restoration

After independently verifying the corrected Host against the retained journal,
use the task approval and confirmed checkpoint with `blockedVerification` in
place of `gate`. Provide the latest architecture adoption's exact `id` and
`revision` and the matching pending verification `diagnostic`. The stopped run
must have blocked while restoring that adoption before any model activity.
The command queues the original receipt. It neither approves the pending
proposal nor credits any verification result.

## Resume an explicitly cancelled engineering checkpoint

Only after the operator requests resumption, use the task approval with
`cancelledTask` containing the exact terminal journal `run` and original
operator `reason`. Use a verified replacement runtime. This requires an
inactive, confirmed checkpoint before publication, with no gate or competing
work. The transaction records the new approval and queues the same receipt.
The original cancellation remains in the journal. Ordinary Retry cannot
reverse an operator cancellation.
