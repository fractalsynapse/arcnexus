# Single-login workers and protected staging publication

The architect approved implementation in Codex chat on November 30, 2026.
Issue [#774](https://github.com/fractalsynapse/arcnexus/issues/774) starts from
verified staging commit `e855b79f`, the squash merge of PR #773. Its tree matched
the independently reviewed head and passed staging CI.

## Single-login execution

Qualify one launcher-owned App Server with one managed sign-in. Run three live
threads in three isolated worker containers and retain the fourth receipt in the
existing queue. Each receipt retains its worktree, branch, journal, runtime and
activity-scoped MCP tools. Verify that cancellation affects only one thread and
that the shared authentication owner can refresh without disrupting the others.
If the remote-environment path cannot enforce this, qualify a supported central
token handoff to separate App Servers. Neither path may fall back to concurrent
writers of a shared credential cache. Keep the existing harness available for
legacy bindings and hold rollout until the live acceptance gate is met.

Execution consumes App Server through a Cordis harness adapter. Reuse request
construction, checked edits, output validation and the journal. Capture complete
safe observations and keep credentials out of evidence. Preserve exact cancellation,
recovery and approval semantics. The launcher schedules a provider-wide rolling
pool with a configurable concurrency of three by default. Free a slot only after
a durable hold or settlement, and preserve receipt identity during restart.

## Protected staging publisher

Contributors retain ordinary branches and PRs. An authorized maintainer can submit
an existing PR through Commands. Collaboration supplies the trusted publisher, which
keeps its credential outside worker containers and participates in the existing
fenced Delivery boundary. Require repository rules that reserve final staging writes
for the publisher while applying required review and checks. Enable those rules only
through separately authorized repository setup.

Read the current remote destination and verified PR head. A moved destination
returns the same issue and PR to existing staging preparation. Run affected Host
checks and independent review for the updated candidate. Route scoped engineering
repair to the owning steward and cross-owner or plan changes to Direction. A fork
whose branch ArcNexus cannot edit remains held for the contributor. A mergeable PR
whose evidence names an old base remains stale.

Under the staging lease, reobserve both identities, verify publisher exclusivity
and request a head-pinned squash merge. Keep uncertain effects fenced until
reconciliation. Confirm the integrated tree and exact parent, then run post-merge
checks before reporting Verified on staging. Respect external CI when required.

## Acceptance and rollout

Exercise real Host confinement and PostgreSQL with the one-login rolling pool,
slot refill, cancellation, refresh, approval resume and launcher restart. In a
disposable GitHub repository, demonstrate clean-but-stale rebuild, textual and
semantic repair, a contributor PR, lost acknowledgement and refusal of a publisher
bypass. Use the same issue and PR through correction. Deliver independently
reviewed harness and publisher changes to staging. Drain existing Hosts before
any required manual database migration and enable new bindings only after their
respective live qualification.

## Qualification record

- PR #773 landed at `e855b79f`. The exact reviewed tree passed the
  [staging checks](https://github.com/fractalsynapse/arcnexus/actions/runs/46382114982).
- The installed App Server opened three credential-free executor environments
  and reported a different scoped MCP tool for each thread. The launcher confirmed
  one managed ChatGPT account using device-code authentication. The full live
  test stopped before inference when Docker could not apply the required
  `arcnexus-host` profile. It must be rerun on the normal Host policy.
- Local publisher tests exercise the exact request and PostgreSQL claim,
  movement of staging, retargeting, provider denial, a lost reply and post-merge
  checks. The [public synthetic repository](https://github.com/fractalsynapse/arcnexus-publisher-qualification)
  has independent review and status rules and passing staging push CI. Live
  publication requires the GitHub App installation and the dedicated writer rule.
- Existing contributor PRs require an accepted contract for the trusted import
  of an exact external tree and reuse of the existing PR. The current
  [Execution](../../../execution/contract.md) and
  [Delivery](../../../delivery/contract.md) obligations still govern.
