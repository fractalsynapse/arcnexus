# Recover post-merge checks through Direction

Proposed under [#788](https://github.com/fractalsynapse/arcnexus/issues/788).
Run 267 passed independent review, then held publication before staging moved.
The architect approved the [exact amendment](post-merge-recovery.patch)
`44951221` on December 1, 2026 against staging
`69c94c47d09bbb3f2027b8ed06b3f0ded01abbb1`. The contract registry records
approval and the superseded digests.

## Project policy

The proposal adds `checks.staging` and `checks.production` to the ArcNexus
catalog using `repository-tests`. That operation builds and tests its checkout.
The proposal adds its explicit `tool: check` binding because the catalog
validator requires it for the existing staging mechanism. Activity bindings
continue to govern model tool discovery.

On staging, the Host runs the check against the pinned landed commit. On
production, the Host runs the source check on the exact maintainer-merged
`main` commit. Verification of published packages or deployed services also
requires their own live checks and trusted release evidence. The source test
alone establishes no live release claim.

## Implementation and verification

1. Extend the resolved catalog schema and reuse the existing confined check
   validator and landed-check runner. Validate the production binding and
   verify check identity against the intended revision. After approval,
   bootstrap the check declarations through the repository staging workflow
   and preserve the retained #787 candidate for reconciliation against the
   newly approved staging parent.
2. Keep a durable barrier in the existing staging publication coordinator
   while the landed commit is unverified. Reconcile lost acknowledgments before
   dispatch. Pass confirmed failed checks and retained logs to Direction in the
   same invocation. Verify the scoped repair through the ordinary acceptance
   and independent review path, then recheck the exact corrective landing
   before releasing publication. Cover a concurrent unrelated publisher and
   restart during check and repair.
3. Bind production observations to a maintainer-authorized release. Reuse the
   task admission and evidence path for the incident, with production-outage
   priority. Exercise a failing check, duplicated observations and a
   separately authorized corrective publication. Record the main commit and
   any applicable tag or live artifact identity with passing check evidence.
4. Extend the existing receipt retry operation. Have the server resolve the
   retained checkpoint from admission through publication, and wire the Web,
   API, MCP and CLI through the shared command. Exercise restart and retry from
   a failed activity, a staging check hold and a production verification hold.
   Verify that stale or ineligible requests cannot reopen a decision or issue
   another publication.

The staging increment covers retained hosted Plan, Architect, Run, and
refinement receipts and the trusted production observer's retained incident.
The shared hosted Release receipt still needs a configured production observation
provider and a Host admission path. Keep #788 open for that integration.
