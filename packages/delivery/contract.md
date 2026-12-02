# Delivery plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Consume one assembled candidate, its retained engineering base and the
accepting verification verdict. Match the exact candidate tree, source
revision, base, applicable checks and review evidence before an effect.
Retain one stable work record and one stable review record. An authorized
contributor import keeps its original issue and pull request or review
record, provenance and exact head authorization. Execution may push checked
checkpoints to the work branch through the Git repository service. Checkpoint
availability confers no publication authority. Preserve milestone
attribution from the single worktree.

Under the repository-scoped fenced integration lease, authorize one
durable dispatch. Bind it to the canonical repository, target ref, expected
target head, reviewed source commit and tree, captured acceptance and
applicable review and check evidence. Retain the exact prepared landing
commit before dispatch. Its tree must equal the independently reviewed tree,
and its only parent must be the expected target head. Keep the staging
credential under trusted publisher authority outside agent access.
Only the authorized staging ref may advance, and the publisher requires a
fast-forward update conditional on the target still matching the expected
head. Main, tags and production publication remain under the human
maintainer's separate authority.

For ArcNexus-generated work, the journal's immutable reviewed candidate is
the source authority. Its collaboration record documents that authority.
For imported contributor work, bind the exact source repository, branch,
head, original review and work record, and current authorization. Require a
live source comparison in the same transaction as the guarded target update.
A host without this capability retains a named hold on the original import.
A preliminary source read and a target-only update cannot satisfy this
guarantee. A changed source requires renewed bound authorization and applicable
checks and independent acceptance. A changed target returns the same work for
accountable repair against the new base. Retain a named hold for a foreign
fork or an unwritable source.

Use the same publication path and repository authority for standalone and
hosted commands. An inventory or refinement receipt retains its root
authority and binds each publishing child through approval waits and restart.
Plan, Architect, approval continuations and explicit task runs use the same
fence. A Host without the authoritative coordinator or a supported guarded
write retains a named hold. Release the lease while waiting on unrelated
checks or human action.

Reconcile an uncertain dispatch before another holder can publish or the
same intent is retried. Confirm the retained landing commit, tree and parent
on staging or in its verified ancestry. A definitive conditional refusal may
release the fence. An unavailable or inconclusive observation retains it.
Report Verified on staging only after confirming exact landing and the
required checks on that commit. Preserve accepted evidence and checkpoints
when delivery holds. Delivery cannot edit the candidate, approve a review
or waive a configured gate. A repaired or rebuilt candidate needs fresh
affected checks and independent acceptance under the same work and review
identities. Ordinary staging repairs and retries add no human approval.

After verification, reconcile the work and review records independently of
the Git effect. On GitHub, link the verified landed commit in an idempotent
comment on the original PR and close it only if it still represents the
delivered head and target. Preserve newer or retargeted work and retain
observed forge state. Reconcile a closing operation that races with a
provider change without discarding newer work. A documentation failure
can be retried without another Git write. Production observation and incident admission follow the [Release contract](../release/contract.md). Simulation is deferred.

Keep a durable repository and target publication barrier from the confirmed
landing until its required staging checks pass. Install it under the publication
fence before releasing the short lease. Unrelated candidates may continue
engineering and review while their staging publication waits. Preserve the
landed commit, parent, reviewed tree and the applicable policy across retries.
Do not roll the branch back or erase the failed observation.

A confirmed failed post-merge check retains the exact check identity, landing,
policy, diagnostic and evidence. Return that failure to Workflow for Direction
in the originating task. Temporary or unavailable observations retain an
explicit pending or retryable checkpoint without manufacturing a check failure.
Retry first reconciles the prior landing and continues its verification without
repeating the Git write. A confirmed failure owns a scoped repair lane through
the same publication fence. Only a corrective candidate linked to that failure
may publish through the barrier. Use current staging as the corrective base.
Require fresh affected checks and independent review on the corrective candidate.
Preserve the original work and review records and link a corrective review
record when the original cannot represent the new head. A corrected landing
must pass its own required staging checks before the barrier is released and
the originating delivery is complete. Every continuation preserves the
identity and observations of the earlier landing.

### Reviewed delivery records

Use the admitted Collaboration review template for the final candidate's issue
link, original intent, confirmed changes by owner, criteria and evidence,
applicable independent verdict, known risks and deferred work. Label configured
checks still outstanding as pending. Refresh changed facts on the same
ArcNexus-authored record when the candidate is repaired or check state changes.
For an imported review, publish a templated ArcNexus update on the original
record. Apply this documentation behavior to a Git-only review record as well.

Before obtaining write authority, render and retain a specific staging landing
commit message using the admitted commit template, confirmed contributing
commits and the applicable review. Use independently suggested wording when
it matches those facts. Bind the message to the already defined landing object
identity, tree and parent. A resumed dispatch uses the retained landing
object. After the applicable post-landing checks, add the templated delivery
update with the exact landed commit, check outcome and any follow-up. A
publication result and a pending record update remain separate. Human authority
for production publication remains unchanged.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| DE-1 | A candidate without an accepting verdict cannot be captured; the refusal names the missing verdict. |
| DE-2 | `capture` records the retained assembly base as the publication parent. A regression built from the **actual production assembled record**, not an assignment-shaped fixture, proves it; a fixture that hides the real record shape fails this scenario. |
| DE-3 | Publishing from the architectural authority revision or from a verification checkout is refused with the three identities distinguished. |
| DE-4 | A configured delivery retains one work and review record, observes all required checks and review, conditionally advances staging to the exact prepared commit and verifies its tree, reviewed parent and post-landing checks. |
| DE-5 | A push whose outcome is unknown is followed by a provider inspection; the retry is justified by the observed state, and no blind replay occurs. The uncertainty alone does not raise a human gate. |
| DE-5b | An observation showing an unavailable external prerequisite, including a missing credential or irreversible provider state, retains a named hold with the required action. It is not a request to approve routine implementation and never authorizes bypassing a delivery gate. |
| DE-6 | A second delivery attempt for an already landed candidate reports the retained identity and can finish pending documentation without another Git write or review record. |
| DE-7 | Conflicting contributions are refused before overwriting recorded workspace content. The goal retains prior attribution and conflict evidence. |
| DE-13 | Delivery cannot widen the candidate: an edit attempted during publication is refused by the checked-edit path. |
| DE-14 | Staging integration uses one delivery path and derives its status from retained observations and provider facts. |
| DE-15 | The delivery record holds ids and digests only; no Git object content is duplicated into the store, and the store survives a repository garbage collection unchanged. |
| DE-16 | Two sequential owners retain attribution in one candidate and one review record, with a shared work branch. |
| DE-17 | Uncertain publication is reconciled before retry. A publication-discovered engineering defect returns for accountable repair, then refreshed affected checks and independent review. The original work and review records are reused without editing a candidate during publication. |
| DE-18 | Two candidates prepared from the same staging head cannot both publish against that head. After the first integrates, the second retains its work and review records and must present refreshed affected checks and an applicable independent verdict for the new staging target. A lost merge response creates no duplicate effect. |
| DE-19 | An authorized contributor candidate retains its original work and review records and uses the same verification and fencing. A matched source guard and target update are enforced in one transaction before verifying the landed commit and checks. |
| DE-20 | A moved staging head, changed contributor source, foreign fork, unwritable branch or unsupported two-ref guard cannot land under stale or unavailable authority. The same work and review records and retained provenance survive the hold or repair. |
| DE-21 | Every staging-capable command uses the same authoritative dispatch path. A hosted round with multiple publishing children or an approval continuation resumes its exact receipt and can reconcile a child effect without replacing the root. |
| DE-22 | A write for the wrong repository, ref, source authority, tree or parent is refused. A lost acknowledgment retains the prepared commit identity and never triggers a blind second publication. |
| DE-23 | A failed GitHub comment or close is retried independently after verified delivery. The recorded outcome retains the verified landing, real provider state and any still-pending documentation follow-up. |
| DE-24 | A failed check on a confirmed staging landing blocks unrelated publication for that target. The same task receives the failed check and repairs it through reviewed conditional publication. After an interruption, retry reconciles the existing landing without another Git write and clears the barrier only after applicable checks pass. |
| DE-26 | The review record explains the exact accepted candidate and status of its checks. Staging receives a descriptive commit with the reviewed tree and exact parent. A restarted dispatch keeps that commit identity and a repeated update records the landing only once. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

DE-8, DE-9, DE-10, DE-11, DE-12
