# Steward-owned contract changes and write boundaries

**Status** The human architect approved amendment `3562677a` on 2026-11-28. The [exact patch](steward-contract-approval-sequence.patch) and [digest manifest](steward-contract-approval-sequence.json) preserve the reviewed staging baseline and bytes. The work branch applies the approved clauses alongside the previously accepted Architect profile and revision contracts. The [registry](../../../../docs/interface/registry.yaml) retains the previous digests and records the approval. This amendment supersedes the [combined-approval draft](steward-owned-contract-changes.patch).

## Why this needs an amendment

The ownership-check proposal exposed a gap between drafting and authority. Architect can currently include any registered contract in its proposal. The trusted Host checks the approved proposal and baseline, so a human-approved batch can change another component’s contract without a recorded contribution from that component’s steward. Agent checked edits already enforce owner and protected-path checks. The amendment closes the gap in the proposal and Host application paths and requires the same write boundary across all persistent agent-initiated effects.

The operator cancelled the ownership-check run at its review gate, before approval, file writes or a child Run. Its CLI and Commands contract drafts are the motivating example. [Proposal eligibility](../../src/proposal.ts) · [Protected application](../../../execution/src/architecture-edits.ts) · [Checked edits](../../../execution/src/edits.ts)

## One Architect timeline

1. **Approve Architect’s own changes first.** Architect presents its owned files and the intent of the assignments it wants to request. After human approval, Direction’s tracking service opens or reuses the shared issue. The Host writes the approved files into the issue worktree and commits them. The Director agent starts planning from that committed checkpoint.
2. **Approve each steward’s contract changes as it executes.** Direction assigns work to the captured owners with paths, dependencies and acceptance criteria. Each affected steward authors or confirms its own exact batch. Its separate approval authorizes the Host to apply the batch and derived registry changes, then commit them before implementation that relies on them or the next assignment starts. In this example, the Commands and CLI stewards receive separate approvals for their contracts. An implementation-only assignment follows its usual engineering checks.
3. **Verify and deliver together.** Every handoff starts on the latest committed files. The Host may adopt updated bindings after validating their required implementation. Committed files remain readable while a binding awaits adoption. Required ownership and Architect checks pass before independent review. Delivery reuses the same issue, branch and staging PR, and every approval, write and steward activation appears in the same Architect timeline.

A decline at the initial Architect gate ends the draft before delivery starts. A decline at a later required steward gate preserves earlier approved commits and pauses the work that depends on that batch. Retry and restart retain the issue, PR and timeline and continue from the recorded checkpoint.

## What implementation must prove

The exact acceptance scenarios are in the patch. Exercise the real tool boundary and native confinement for Architect and ordinary stewards. Cover denied foreign and unowned targets, ambiguous ownership, protected paths, unsafe aliases, and attempted persistent effects from generated output or command checks. Observe an owned checked write and its receipt. Inject an unreceipted candidate delta and verify that publication and independent review hold it.

Run a multi-owner contract fixture through Architect approval, its committed application, Direction planning, separate steward approvals and their committed applications. Check the actual filesystem and reported source checkpoint at each handoff, including a restart between approval and commit. Exercise a declined later batch and a revision that preserves earlier approved work. For the live ownership-check acceptance run, verify implementation, adoption and a passing ownership check before independent review in the same timeline.
