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
legacy bindings and hold rollout until the live acceptance gate is met. Use
managed device-code sign-in by default, with an explicit browser callback
fallback. [Codex App Server protocol](https://learn.chatgpt.com/docs/app-server)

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

The publisher uses one repository-scoped GitHub App installation. The trusted API
mints separate short-lived installation tokens for reading rules and for merging.
GitHub exposes bypass actors only to ruleset writers, so the rules token requests
repository Administration write access and is used only for GET requests. The
merge token requests Contents write and Pull requests read access. Approve the
App's repository permission change separately before enabling the binding.

Read the current remote destination and verified PR head. A moved destination
returns the same issue and PR to existing staging preparation. Run affected Host
checks and independent review for the updated candidate. Route scoped engineering
repair to the owning steward and cross-owner or plan changes to Direction. A fork
whose branch ArcNexus cannot edit remains held for the contributor. A mergeable PR
whose evidence names an old base remains stale.

Under the staging lease, reobserve both identities, verify publisher exclusivity
and request a head-pinned squash merge. Keep uncertain effects fenced until
reconciliation. Confirm the integrated tree and exact parent, then run post-merge
checks before reporting Verified on staging. Capture the project's declared
post-merge operations in a staging check policy and run them from an isolated
checkout of the landed commit. The before-merge acceptance list remains the
input to independent review. Respect external CI when the repository requires
it. [GitHub rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository)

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
  one managed ChatGPT account using device-code authentication, then read and
  refreshed it after restarting the trusted process. The full live test stopped before inference when Docker could not apply the required
  `arcnexus-host` profile. The production receipt-scoped bridge is now wired.
  The test must be rerun on the normal Host policy before activation.
- Local publisher tests exercise the exact request and PostgreSQL claim,
  movement of staging, retargeting, provider denial, a lost reply and post-merge
  checks. The [public synthetic repository](https://github.com/fractalsynapse/arcnexus-publisher-qualification)
  has independent review and status rules and passing staging push CI.
  The installed App now has the dedicated synthetic writer rule. The fixture
  requires zero GitHub approvers. On GitHub, the ordinary credential was refused,
  [A's](https://github.com/fractalsynapse/arcnexus-publisher-qualification/pull/1)
  discarded merge response was reconciled against the exact landed tree and
  parent, and [B](https://github.com/fractalsynapse/arcnexus-publisher-qualification/pull/2)
  reused its PR after a stale-base refusal and merged without a new GitHub
  approval. Both exact landing commits passed the required push check.
  GitHub refused both a current-base candidate with failed required CI
  and a merge retargeted after the publisher's final identity read.
  The conflicting candidate retained its original PR after repair.
  Protected publication consumes the exact independent ArcNexus verdict and
  honors external gates already configured.
  Declared native post-merge checks run in a separate checkout of the exact
  landed commit. Standalone hosted Plan and Architect have opt-in receipt-scoped
  publication and fenced recovery. Live qualification remains separate.
- The architect approved exact amendment `a021fcb4` in Codex. It updates
  [Execution](../../../execution/contract.md) and
  [Delivery](../../../delivery/contract.md) for the trusted import and existing PR
  binding. A trusted gateway maintainer grant enables exact-head submission.
  Full live qualification still requires the normal Host policy and a real
  contributor run through independent review and protected delivery.

## Cutover

The architect directed ArcNexus to use the migrated execution path on December 1, 2026. Hosted assignments must name an exact command receipt and use the trusted
launcher's managed App Server. Credentials for the signed-in account stay in
that launcher. The hosted worker validates its broker before taking a receipt.

Before activating the real repository rules, cover every publication entry point
that can change staging. Standalone Plan and Architect receipts, explicit hosted
tasks and authorized contributor PRs already use the protected publisher.
Standing-goal rounds and refinement must retain that same fence for all
publication-capable children and recover against their original receipt.
