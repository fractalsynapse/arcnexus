# Run independent hosted tasks concurrently

**Approved and applied.** The architect approved `50c7b5b5` and authorized
Codex to apply its exact bytes. The [patch](parallel-task-execution.patch)
and [digest manifest](parallel-task-execution.json) identify the approved
baseline, locked files and registry changes.

## Execution and delivery

Allow two or more independent explicit task requests for the same hosted project
to make progress at the same time when compatible Host capacity is available.
Each task captures the verified staging revision at admission and keeps its
receipt, authority, checked writer, issue branch, worktree, provider session and
evidence distinct. Repeated requests for the same logical task cannot open
competing writers. The standalone CLI and hosted Plan, Architect, inventory Run
without a goal, and refinement retain their existing serial semantics.

The shared staging branch still has a single integration authority. When task A
and task B start at the same staging commit, A can integrate first. B retains
its review and delivery history. If staging has moved, Workflow reconciles B
against the new target using the same issue and PR. Fresh affected checks and
an applicable independent verdict are required before attempting integration.
If the provider cannot guarantee the verified head and target at integration
time, Delivery records a hold. Production release authority stays with the
architect.

## Implementation sequence

1. **Prove admission with the real Coordination store.** Replace project-wide
   hosted request and root-run exclusivity with a transactional policy for
   compatible lanes and fenced ownership per execution. Verify same-goal replay,
   exclusive-phase conflicts, claimant loss and replacement, and preservation
   of existing SQLite cutover and PostgreSQL records. Drain old writers before
   activating the new policy. [Coordination](../../../../packages/coordination/contract.md)
2. **Bind Host capacity to an exact receipt.** Evolve the launcher assignment,
   Host claim, and existing Execution boundary together. Prove separate
   worktrees and credential/session protection with native confinement. Exercise
   overlapping activations, cancellation, and restart with the other task still
   running. Keep supplier work and sequential milestones inside the originating
   execution. [Execution](../../../../packages/execution/contract.md)
3. **Protect staging integration.** Exercise two candidates from one target,
   conflicting edits, target movement after verification, and an uncertain
   merge acknowledgment. Use the existing Delivery repair path, preserving
   the issue and PR while refreshing affected verification.
   [Delivery](../../../../packages/delivery/contract.md)
4. **Expose execution-scoped controls.** Register authorized reads and
   notifications through Data and Commands. Use the same receipt identity in
   REST, MCP, connected CLI, and Web. The UI opens each execution in the shared
   workspace, subscribes only to its receipt and journal, and sends answers and
   Stop to that exact run. Use the existing shared dialogs, selectors, evidence,
   timelines and file views. Release consumes verified staging evidence through
   its own trusted feature registration.
   [Commands](../../../../packages/commands/contract.md)
5. **Verify through the assembled platform.** Run the affected owner suites and
   specification checks, then exercise two real tasks on an isolated
   PostgreSQL, Web, API, and native Host installation. Show progress on both,
   a question or cancellation on one, restart recovery, and staged delivery
   after a target advance. Record native, deterministic, and live evidence
   separately. Obtain independent review and verify the staging delivery.
   [Qualification](../../../../docs/plans/self-development-mvp.md)

## Cordis coverage in the web workspace

Trusted browser composition installs Plan and Architect as separate feature
plugins. They contribute panels, file routes, launch requests and timeline gate
routing through the shared registrations. File saves use the same Commands
transport with domain-specific request builders. Page settings select from
registered displays. Plain React components, hooks and resource helpers stay
within those plugins. The trusted browser entry chooses the installed features
and supplies the current navigation manifest.

Run uses the same agent workspace plugin registration and panel projections.
Receipt-specific reads and subscriptions enter through the shared command
binding. Project and receipt identity still gate every mutation.

## Deployment and verification

Drain and stop existing Hosts before applying the PostgreSQL migration. Run
the existing DB setup command with the runtime role credentials so the gateways
and Host receive their staging-fence grants. Start updated launchers with one independently authenticated Codex home per
concurrent slot. The launcher mounts a distinct worktree and state directory
for each assigned receipt and preserves them for recovery.

Staging writes require a provider mechanism that protects both the reviewed
PR head and reviewed staging base at merge time. The currently configured
GitHub adapter surfaces a hold when it cannot supply that guarantee. An
unresolved staging effect retains its receipt and takes priority over later
staging attempts until it is reconciled.
