# Same-run recovery when staging checks were missing

Status: Adrian Webb approved exact amendment `19bdfcab` in Codex and authorized
its application. The approved contract patch is applied under issue #788.

## Observed case

This is the existing **Maintain complete and unique component ownership** run,
retained under issue #787. It is blocked at staging before any publisher
dispatch. Its original staging revision `69c94c47` has no native staging checks.
Current staging `2891bcdb` declares `repository-tests`. The old receipt remains
bound to its original Host image and its original evidence. Pressing Retry today
restores that binding and reads the old publication parent's check policy.

The retained issue checkpoint merges into the observed staging revision cleanly
in an isolated Git object store. This is a Git merge preview. Checks and
independent review for the resulting candidate remain outstanding.

## Proposed Retry behavior

1. Resolve the existing receipt, owner, generation and terminal staging hold.
   Require durable evidence of missing staging policy, the exact retained
   publication and checkpoint, and definitive absence of a dispatched or landed
   staging effect. A structured failure class is the forward path. Older rows
   must be supported by matching trusted Delivery evidence and provider and
   fence observations. UI text alone never establishes eligibility.
2. Fetch the head of the configured staging ref from the canonical upstream.
   Check lineage and select a compatible Host deployment approved for
   recovery under the existing architecture authority. The request cannot
   supply a ref, a policy, a runtime or a write grant.
3. Bind that decision to the same receipt and generation. Append a recovery
   record with the original candidate, evidence and authority, the new staging
   revision and policy, and the validated runtime transition. Carry original
   receipt identity, execution ID, goal, accepted criteria, work and review
   records, approvals, completed activity position, and evidence forward.
4. Prepare the existing checked issue branch on that staging parent through
   the existing preparation and repair path. Revalidate retained ownership,
   operation bindings, approvals and evidence. Completed activity stays
   complete where its evidence still applies. Route conflicts or affected
   work to the accountable owner inside the existing run. Incompatible
   authority or unavailable confinement is a named hold.
5. Run fresh affected checks and obtain fresh independent review for the new
   tree and base. Only the existing fenced publisher can land it. Run required
   staging checks on the exact landing. A repeat Retry or interrupted recovery
   reuses its retained continuation and never issues a second blind write.

An already dispatched or uncertain write must be reconciled against its original
intent first. An already-landed candidate remains bound to the policy that
applied at landing. Ordinary activity, approval and review-documentation retries
keep their existing behavior.

## Implementation and verification

- Delivery distinguishes the missing-policy hold from other provider failures
  and uses the existing stale-staging preparation path for eligible retries.
- Coordination persists the recovery binding using the existing claim and
  receipt generation. API and the launcher use that same effective binding for
  assignment and claim. Original run and runtime provenance stay readable.
- Execution validates the trusted deployment and uses the retained issue branch,
  checked receipts, confinement, and evidence revalidation. Workflow keeps its
  existing activity and approval cursor. Commands keeps its current Retry
  entry point.
- Start with a failing public regression for a retained old-parent policy hold.
  Verify with an isolated hosted PostgreSQL receipt and real confined Host. Test
  a compatible advance, a conflict, an inactive or incompatible worker, a moved
  staging head, an uncertain or confirmed write, duplicate Retry, and restart
  after the recovery binding is recorded. Verify original event and artifact
  identities and independent acceptance of the new candidate before Git write.
- Deploy the independently reviewed fix to the local app and capacity provider.
  Re-observe the exact receipt and current staging before enabling recovery.
  Leave the actual Retry submission to the operator.

## Exact review artifacts

- [Contract and registry patch](staging-retry-recovery.patch)
- [Baseline and before/after digests](staging-retry-recovery.json)

The patch applies only after exact human approval and named editor delegation.
Approval of this change does not authorize widening any steward's permissions,
changing candidate acceptance, or publishing outside the existing fence.
