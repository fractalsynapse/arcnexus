# Portable Git publication and collaboration providers

The architect approved exact amendment `24af1237` on December 1, 2026 and
delegated its application to Codex for [issue #774](https://github.com/fractalsynapse/arcnexus/issues/774).
The [contract patch](portable-git-publication.patch) applies to the verified
staging baseline. The [manifest](portable-git-publication.json) records its
SHA-256, the baseline, each file's before and after digests, and the registry
changes to record after approval.

Collaboration currently composes GitHub directly, and Delivery requires a
staging pull request. Execution names a pull request and linked issue when
admitting contributor work. The proposed contracts keep exact Git publication,
independent verification and contributor provenance while allowing ArcNexus
work and review records for a bare repository. The proposed Workflow contract
uses the same record names and retains one timeline through Architect and
refinement.

## Implementation

1. Record the architect's exact approval and delegation. Verify the baseline
   and before digests before applying the patch. Record the actual approval,
   previous contract identities and resulting digests in the registry. Retain
   Workflow's proposed stage. Continue on [PR #776](https://github.com/fractalsynapse/arcnexus/pull/776)
   and preserve its managed Codex changes. Replace the unmerged GitHub
   Administration-token design in an additive commit.
2. Compose four independently injectable Cordis services through Collaboration's
   public boundary. Bind Git repository access, work tracking, change review
   and checks to a trusted project configuration. Move GitHub URL resolution,
   App auth, PR states and Actions observations behind their adapters.
   Route Execution's Git operations and Delivery's observations through the
   shared ports. Use the existing Data and journal paths for internal work and
   review records. Retain provider IDs and optional links for the gateways,
   CLI and UI.
3. Reuse the authoritative repository fence and durable dispatch record.
   Persist the exact landing commit before dispatch. Verify that its tree is
   the independently accepted tree and that its sole parent is the reviewed
   staging head. Git updates only the authorized staging ref, requires a
   fast-forward, and compares the expected target head. The trusted bare Git
   adapter also verifies the live source ref in the same server-side
   transaction for contributor work. Hold an imported PR when the host
   cannot enforce that comparison. Match source movement to renewed
   authorization and staging movement to the existing repair loop.
4. Route explicit Run, Plan, Architect and approval continuations, inventory
   Run, and refinement through this publisher. Bind each publishing child to
   its retained root receipt across pauses and restart. Standalone CLI uses
   the same publication contract and the project's authoritative coordinator.
   Confirm the retained commit, exact parent and tree on the target or its
   verified ancestry after an uncertain response. Resolve the fence before
   retrying or admitting another staging write. Run configured checks on the
   landed commit before reporting Verified on staging.
5. After verification, post the landed commit on the original GitHub PR and
   close it when it still represents that delivery. Reconcile a closure that
   races with a change to the head or target. Derive the visible PR state from
   GitHub and retry comment and close independently from publication. Reuse
   the repository-scoped GitHub App grants and keep the three staged rulesets
   disabled.

## Acceptance and cutover

Start with failing regressions for GitHub coupling and unavailable contributor
source guards. Exercise the same publication assertions against a disposable
bare repository and a disposable GitHub repository. Cover competing candidates,
moved staging, a source advance at dispatch, a wrong repository, ref, tree or
parent, missing checks or review, cancellation, and a lost acknowledgment.
Confirm the prior work and review identities survive repair and that comment
or close failures cannot repeat a Git write. Verify the GitHub App can operate
with its existing grants and the publisher refuses production refs.

Use isolated PostgreSQL and the normal confined Host to test one complete
qualification round, including multiple publishing children and Architect
approval resume. Keep the three-round qualification deferred. Run the
repository checks and independent review on the exact candidate, and observe
staging checks. Drain active writers and reconcile or hold uncertain
publications before changing bindings. Retain prior events and approvals
without rewriting identities. Record the verified landed commit and required
post-landing check evidence for both configurations before closing the
migration.

## Initial implementation

The Git repository service validates a prepared landing commit against the
reviewed tree, staging parent, trusted repository and authorized destination.
Its standard push transport uses an explicit expected-head lease and requires
a host that enforces direct branch refs. Its bare adapter locks and compares
the live contributor ref in the same transaction that advances staging. A
push-only binding holds imported contributor work when the source guard is
unavailable.

The isolated Git tests use actual repositories and the public Cordis service.
They exercise racing candidates, stale staging, moved contributor work,
unsupported source guards, wrong repositories and commits, and symbolic refs
that could redirect a push to the protected branch. The next integration
milestone connects this service to the retained Delivery dispatch and the
separately configurable work, review and checks providers.

## Landing identity and recovery

The Git service prepares a reproducible commit from the reviewed source,
tree and staging parent. Delivery records the resulting identity before
opening the existing staging dispatch marker. It uses the Git target or
its verified ancestry to recover a lost response, including from a
replacement checkout without its original work branch. It records
confirmation before releasing the marker. A definitive refusal releases the marker.
An inconclusive observation leaves the effect fenced. A previously confirmed
landing that disappears from staging cannot be republished automatically.

The isolated PostgreSQL test reopens the same Architect receipt and
publishing child, verifies that the root cannot clear the child's marker,
and confirms the recorded commit without dispatching again.

Workflow composition still needs to supply the trusted publisher and durable
authority for every entry point and to connect checks and collaboration
reconciliation before cutover.

At the hosted boundary, the publisher reconstructs the deterministic landing
in its own temporary Git store from the exact reviewed source. The existing
receipt fence must admit that exact intent before the publisher can update the
ref. GitHub's Contents-scoped installation token is used only in the trusted
publisher's Git subprocess. Bare Git uses the same intent and server-side
ref transaction.

Hosted Delivery now sends the exact Git intent to the internal API publisher
after review and candidate checks. The API claims it once on the existing
PostgreSQL fence. Inventory Run retains a receipt root with goal children.
Refine uses its existing root. GitHub review documentation runs after the
landed checks and retries through the same receipt. The Host composes separate
Cordis work, review, and checks bindings.

The disposable GitHub repository refused a direct update while its existing
staging rules were active. With those two fixture rules temporarily disabled,
the Contents-only App grant landed the exact commit
[6320ccf9](https://github.com/fractalsynapse/arcnexus-publisher-qualification/commit/6320ccf92393a46b53bfeb5fd9a24a86cd851b34).
The publisher refused a second stale dispatch, a production target, and an
imported source without an atomic two-ref guard. The fixture rules were restored
and main stayed at its original head. The review adapter closed
[the disposable review](https://github.com/fractalsynapse/arcnexus-publisher-qualification/pull/17)
after linking the verified commit once across two calls.

The bare Git adapter has a real API and PostgreSQL dispatch test. A complete
ArcNexus round with managed inference and independent verification remains
necessary for cutover.

For the catalog, a Git-only project is identified by a canonical file URL of
an explicitly bound, direct bare repository. Operators can select that
binding through the existing project operation. Launcher and gateway Git
reads use the same narrow transport and retain exact objects. Catalog input
grants no access to an unbound repository or an alias.

Work checkpoints and recovery now use a separate Git ref service. The bare
adapter exposes internal work and review records in the task journal and uses
captured native checks. A checkout can opt into the existing hosted receipt
coordinator for all foreground CLI commands. It verifies the selected
project against the local origin before submission.

For hosted bare Git, the launcher can mount the repository read-only. Work
checkpoints transfer checked Git objects to the trusted API under the active
receipt. The API compares the exact journaled work ref, previous object and
new head, and writes only the assigned work ref. Staging remains on its
separate reviewed dispatch.

An isolated managed Codex Host and PostgreSQL completed an explicit bare
Git task and then one Plan → Architect → Run round. The round retained one
root receipt and staged two independently reviewed children in order. Both
landings matched the prepared trees and sole staging parents and passed
the captured post-landing check. The synthetic Architect assessment made no
changes. Exact approval resume is exercised separately through the hosted
PostgreSQL boundary.

Independent review required two corrections. Bare Git now verifies both
ref types while Git holds the prepared transaction's locks. The GitHub
adapter journals its close attempt and uses the installed App's provenance
to retry corrective reopening without affecting publication. It recognizes
only the App's exact verification comment on retry.
