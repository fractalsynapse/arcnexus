# Project agent concurrency

`agentConcurrency` is the authoritative positive integer limit on concurrent
agent Hosts for one project. It is stored by the platform catalog and read
through the `project-settings` data operations:

- `read` — returns the project's `agentConcurrency` alongside its revision and
  documentation directories.
- `concurrency` — returns `{ agentConcurrency }` for the authenticated project.
- `setConcurrency` — accepts `{ agentConcurrency }` (a positive integer) and
  updates the catalog value for the authenticated project; the response is the
  saved `{ agentConcurrency }`.

The default is `1`. An unrelated principal or a non-positive/non-integer value
is refused by the existing authenticated data-operation boundary.

## Launcher scheduling semantics

Platform assignment notices include the project's current `agentConcurrency`.
The launcher updates its `ReceiptHosts` capacity from each notice and therefore
does not require a launcher restart when the setting changes. The same live
capacity is used to admit queued offers and to decide whether a suspended Host
may resume.

- At `1`, one Host owns the provider slot. Further queued receipts remain
  queued and report a capacity wait (`waitReason: capacity`) until a slot is
  free or the limit rises.
- Raising the limit to `4` while the launcher PID is unchanged admits up to
  three further queued receipts; each subsequently claimable receipt launches
  and drains. Lowering the limit does not kill already-running Hosts; new
  starts and suspended resumes are bounded by the new value.
- The launcher log records capacity/assignment decisions without exposing
  credentials. The setting and assignment notice carry the limit; the receipt
  `waitReason` remains the durable scheduling observation.

## Evidence and remaining qualification

Production wiring and deterministic scheduler coverage are in
`packages/platform/src/host-assignments.ts`, `apps/launcher/src/assignments.ts`
and `apps/launcher/tests/unit/receipt-hosts.test.ts` (a queued second offer is
blocked at 1 and starts after raising to 4 without restart).

An end-to-end live launcher process qualification that changes the project
setting through the settings API, observes only one Host at 1, then observes
queued receipts launch and drain at 4 with an unchanged launcher PID, is the
remaining W6/W7 qualification item recorded in
[the parity audit](../plans/migration-parity-audit.md).
