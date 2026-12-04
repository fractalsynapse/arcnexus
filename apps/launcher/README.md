# Isolated launcher downloads

Build the repository, create a local artifact directory, then run
`node dist/apps/launcher/src/build.js <artifact-directory> linux-x64` or
`node dist/apps/launcher/src/build.js <artifact-directory> linux-arm64`
from the repository root with Bun on the path. Each build stages the binary
and its SHA-256 checksum together. Use a new artifact directory for a new
deployment.

Mount the artifact directory read-only into the isolated API service and
point `ARC_LAUNCHER_ARTIFACTS` at that container path. The Connection manager
lists the Linux architectures and enables downloads for staged builds.
`GET /launcher-builds` advertises the available targets and checksums.

Builds for this release require a Linux host with Docker. Load the
[AppArmor policy](../host/README.md#isolated-hosted-workflow-setup) on the machine
running Docker before registering the launcher. The one-time installation uses
two shell commands. The same setup describes database and image configuration.

## Provider worker capacity

Pass a concurrency value to `configure <api-url> <mcp-url> [concurrency]`
to set the worker capacity across the provider's assigned projects. The
connected launcher uses that value. The default is three. A free worker slot takes the next ready receipt. The
launcher reconciles existing workers after reconnect and retains a failed
worker's slot for recovery of its receipt. A successful exit releases the
slot after the Host has settled the receipt or saved its durable hold.

The launcher uses Linux `flock` (from util-linux) to serialize admissions when a
connection is replaced. It observes Docker occupancy before admitting work.

A Host that uses a separately configured staging publisher takes the trusted
assignment field `"stagingPublisher":{"url":"http://api/internal/staging-publisher","tokenFile":"/private/worker-token"}`.
The private transport token is mounted read-only. The staging publisher retains
its GitHub credentials on its own side of that connection.

### Trusted compatible-capacity handoff

**Public supplier boundary for #809; production composition remains downstream.**
This reference is for Coordination's claim and safe-boundary yield consumers
and the trusted Launcher, Platform and Host compositions that connect them.
It records the producer boundary and the trusted consumer obligations.
The [retained research](../../.arc/research/coordination/bd36c72075e799182194f93efe9201a5a3b7a031bb59211bff355e8fb184c7b4.md)
identifies the missing runtime observation separately from the completed
configuration-admission and Workflow declaration suppliers. Reuse those
suppliers unchanged.

The [public Launcher entry](src/index.ts) exports `capacity`, `CapacityHandoff`,
`CapacityComposition`, `CapacityDecision`, `CapacityObservation` and
`CapacityOccupant`. The installed Cordis service exposes `context.launcher.capacity`.
[Platform admission](../../packages/platform/src/admission.ts) binds the
operator, provider, project, canonical remote, receipt, admitted revision and
runtime `{ image, base }`. Its validation does not reserve a worker or inspect
Docker. Its current Catalog revision must not replace a receipt's immutable
admitted revision. [ReceiptHosts](src/receipt-hosts.ts) schedules the existing
provider pool under [provider dispatch](src/provider-dispatch.ts).
The [runtime adapter](src/host-runtime.ts) observes running and unsettled
containers; project-matching availability alone does not verify the image.
Launch subsequently verifies the approved image, confinement policy and retained
assignment identity. Neither enrollment nor an admitted provider nor a merely
running container establishes compatible capacity.

#### Public consumer and provenance

Expose the handoff through Launcher's Cordis service and public entry.
Consumers must not import the internal pool, dispatch or Docker helpers.
Trusted composition supplies authenticated connection identity, Platform
admission revalidation and the existing runtime adapter. A command's copied
facts object, trust label or claimed occupancy cannot establish provenance.
Do not expose credentials, local account state or credential paths in the
observation.

Each usable observation identifies the authenticated operator and provider,
verified project and canonical remote, exact target receipt, immutable admitted
revision, approved runtime image/base and the current connection/assignment
identity. Runtime evidence must correspond to that assignment and actual
approved runtime. Reject substituted provider, project, remote, receipt,
revision, image or base before invoking a decision consumer.

The public result distinguishes these observable states:

| State | Meaning for a consumer |
| --- | --- |
| Unavailable | Admission, connection, assignment or runtime cannot be established, or the existing pool cannot serve this exact receipt. Retain an explicit reason; do not allocate or authorize yield from it. |
| Available compatible capacity | Current verified runtime can serve the exact receipt through the existing pool, including reconciled reuse of its own retained worker where applicable. This is usable only inside the validated decision lifecycle. |
| Attributable occupied compatible capacity | Identify the occupying container/worker and its exact receipt, project, revision and runtime. Establish which compatible capacity the proposed yielding receipt actually occupies; a provider-wide count cannot establish that relationship. |

Unrelated or incompatible occupancy can consume a provider slot without
authorizing Refine yield. An unsettled worker remains occupied until existing
reconciliation establishes release. An observation supplies capacity evidence,
not priority, task eligibility, a writing fence or publication authority.

#### Revalidation across a durable decision

The public lifecycle must scope observation and consumer decision to the
existing provider serialization. It must keep the observation valid across the
durable decision or explicitly invalidate it before that decision authorizes
effects. Returning a snapshot followed by an unrelated transaction, or calling
Platform validation only before entering the decision, is insufficient.
Do not add another pool, scheduler, capacity setting or quantitative policy.

The consumer uses a trusted decision capability scoped to the exact observation.
On entry, revalidate admission and assignment and reconcile actual runtime and
occupancy under provider dispatch. Competing observations cannot both spend
the same available slot. Disconnect, admission revocation, assignment or runtime
replacement, and failed launch invalidate affected observations. Reconnecting
or retrying must obtain current evidence; retained snapshots cannot regain
validity by being replayed.

The implementation must define the validity boundary with the durable consumer:
if invalidation occurs while a decision is pending, refuse or abort that decision
before authorization; if the durable decision already committed, retain that
fact and reconcile its effects before release or retry. An uncertain commit is
not a free slot. PostgreSQL row locks do not lock Docker or prevent external
runtime changes. Detecting replacement or loss requires explicit invalidation
and reconciliation, without undoing committed history or affecting sibling
receipts. Expired scope and substituted or invalidated observations must refuse
further use. A failure must not silently fall back to admission-only evidence.

For an ordered claim, Coordination independently checks current eligibility,
exact gates, canonical ordering and its execution fence transactionally while
using the validated available-capacity handoff. Failed startup invalidates
launch readiness and follows existing receipt-specific recovery; it cannot
remain successful allocation evidence.

For yield, the consumer checks eligible focused demand and attributes occupied
compatible capacity to the yielding Refine. Workflow supplies its completed,
effects-reconciled phase or goal boundary through its
[public declarations](../../packages/workflow/src/services.ts).
Coordination validates and durably retains the acknowledgment, pinned inventory
and continuation under its current fence before worker release. An unfinished
boundary or occupancy belonging only to a sibling cannot authorize yield.
Launcher reconciles the acknowledged release before crediting capacity.
The same receipt resumes; exact acknowledgment replay and recovery belong to
the [Coordination contract](../../packages/coordination/contract.md), CO-2/CO-21.

#### Required distinguishing evidence

Public regressions must use only the exported boundary with contract-shaped
claim and safe-boundary yield consumers. Exercise all result states, substituted
identities, configuration admission without compatible runtime, attributable
versus unrelated occupancy, competing observations and invalidation during a
pending decision. Cover disconnect, revocation, assignment/runtime replacement,
failed launch, uncertain decision recovery and reconciliation before slot reuse.

Controlled runtime observations prove the consumer protocol and refusal behavior.
They do not prove native Docker enforcement, durable PostgreSQL integration or
production orchestration. Native enforcement remains separately evidenced through
the [runtime policy](policy/README.md) and [Host setup](../host/README.md).
Canonical #809 Platform, Host, Launcher, Coordination and Workflow assignments
retain production composition and assembled proof. The later supplier answer
must name the actual exported types/service methods, trusted collaborators,
validity and refusal lifecycle, candidate identity and applicable check receipts.
#### Implemented consumer lifecycle

Call `context.launcher.capacity(options)` once per authenticated connection.
`CapacityComposition.identity` comes from authentication; `admission` calls
Platform's exact `validateAdmission` boundary and `assignment` resolves the trusted
local `HostAssignment`. Both receive defensive copies of the pinned target.
The mandatory `runtime.dispatch` is the existing provider dispatch used by
ReceiptHosts, not a separate mutex. `runtime.inspect` reconciles that pool and
returns actual compatibility, availability and attributable occupants. These
collaborators are privileged composition, never command arguments or trust labels.
Existing admission and Workflow declaration suppliers are unchanged.

`decide(target, consumer)` holds dispatch through the entire awaited consumer.
It rejects mismatched authenticated or assignment identities before calling the
consumer. Revoked admission, incompatible runtime or no attributable usable
capacity produces `unavailable` with a reason. Operational errors propagate.
`occupied` requires an occupant with the complete exact target identity.
Snapshots contain no credential or local path.

Within the consumer, use `scope.commit(effect)` once. It re-resolves admission,
assignment, runtime and occupancy and compares them with a private baseline.
Changed evidence, unavailable capacity, disconnect, close, replay and expired
scope refuse before entering the effect. Mutation of the public observation
does not change that baseline. Competing consumers share provider serialization.
The effect must finish reconciliation or retain uncertain effects before it
returns; failed effects propagate and the next decision inspects runtime again.

The composition's `signal` must abort on external invalidation, including
disconnect, revocation and assignment/runtime replacement that can occur outside
dispatch. The durable consumer must observe `scope.signal` and fence or roll back
its transaction if invalidated before durable authorization. Dispatch excludes
cooperating pool changes, not arbitrary Docker changes or database revocation.
The handoff cannot cancel arbitrary JavaScript or roll back an already committed
transaction: a committed outcome remains durable and must be reconciled before
release or retry. Do not compose an uninterruptible transaction that ignores
this signal. After invalidation, create a fresh connection handoff and obtain new
evidence. `close()` invalidates pending capabilities without stopping workers.

The regression fixture now imports the canonical public types and installs the
real Cordis plugin. Its claim and Workflow-shaped yield consumers are controlled
protocol evidence. Native enforcement, real PostgreSQL transactions and the
canonical production compositions remain separate assembled obligations.

#### Cross-receipt yield decision

Milestone `809-launcher-cross-receipt-capacity` extends
`809-launcher-compatible-capacity-handoff` through the same public entry,
Cordis service, composition and decision implementation. The original supplier's
identity, revalidation and consumer criteria and retained evidence remain valid
for single-target decisions.

The exported method is
`decide<T>(target: AssignmentAdmission, consumer: (scope: CapacityDecision) => Promise<T>, yielding?: AssignmentAdmission): Promise<T>`.
Omitting `yielding` preserves the single-target behavior above. Supplying R as
`yielding` establishes F's compatibility and R's attributable occupancy in the
same dispatch, without nested dispatch. `CapacityObservation.yielding?` contains
R's independently validated observation; `identity` remains F. Both identities
are defensively captured, including their independently pinned revisions and
runtime image/base.

For a cross-receipt decision, `occupied` requires both admissions, matching local
assignments, compatible runtime inspections, unavailable free capacity and the
same reconciled occupant set containing R's complete identity. Otherwise the
decision is unavailable or rejects a substituted assignment/connection identity.
The runtime collaborator must establish that the reported existing pool capacity
can serve the inspected target; it must not substitute compatibility for R when
inspecting F. Occupant counts alone are insufficient.

A safe-boundary consumer uses the public handoff as follows:

```ts
await handoff.decide(focused, async (scope) => {
  if (scope.observation.state !== 'occupied') return;
  await scope.commit(async () => {
    // Coordination checks eligibility/order, R's fence and Workflow's
    // completed, effects-reconciled boundary in its durable transaction.
    // Observe scope.signal through authorization and retain the acknowledgment
    // and pinned continuation before reconciliation permits worker release.
    await persistYield(scope.signal);
  });
}, refine);
```

The executable public consumer is
[the cross-receipt regression](tests/unit/cross-receipt-capacity.test.ts).
It installs the real Cordis plugin and uses exported types, without private
Launcher imports. F uses revision A/runtime X and R uses revision B/runtime Y.

The private commit baseline includes both observations and occupancy. Commit
revalidates both admissions, assignments and runtimes under the same dispatch
before invoking the effect. Either identity changing, occupant replacement,
connection abort, close, expiration or reuse refuses authorization. Public
snapshot mutation cannot alter the baseline. Both validations last only for
the awaited consumer scope; snapshots cannot be retained as authority.
External invalidation during the durable effect must abort the composition
signal, and the consumer must fence or roll back before authorization, as in
the lifecycle above. Committed or uncertain outcomes remain durable and require
reconciliation; the handoff does not roll back history or credit a free slot.

The retained red is `339-343-owner-tests.log` (four intended conjunction failures).
Implementation's `339-423-owner-tests.log` passes all seven cross-receipt cases
and the original handoff cases: 40 passed, none failed, one unrelated live App
Server qualification skipped. These controlled observations establish
`809-launcher-cross-receipt-conjunction` and
`809-launcher-cross-receipt-revalidation`; this API and consumer documentation
supply `809-launcher-cross-receipt-answer` to paused Coordination Implementation.
Real PostgreSQL integration, native runtime qualification, production wiring
and assembled orchestration proof remain with the canonical #809 assignments.

### Managed App Server workers

The launcher uses the shared App Server for every exact workflow receipt. Set
`ARC_LAUNCHER_CODEX_EXECUTABLE` and `ARC_LAUNCHER_CODEX_HOME` on the launcher service. Sign in once with
`codex-account login` before connecting. The process owns the private managed
account. Each worker mounts its own checkout, state, and broker sockets. Worker
tool and executor calls use separate capabilities.

Drain active and held receipts before upgrading the launcher and worker image.
Remove any `credentials`, `seedCredentials` and `parallelCredentials` fields
from the trusted assignment and keep the signed-in account on the launcher. A failed start
records private diagnostics under the receipt's state directory. If the init
never reached claim readiness, its slot remains available for other receipts.
Reconnect the launcher after correcting the reported startup prerequisite.

### App Server account qualification

App Server qualification uses one launcher-owned managed ChatGPT account.
Create the account in a dedicated private directory outside project checkouts and
never put that directory in a worker mount. The launcher serializes access to this
account directory and keeps App Server on stdio. The `login` command uses a
device code. Use `browser-login` when the account requires a browser callback.

```sh
node dist/apps/launcher/src/cli.js codex-account login /path/to/codex /path/to/private-account
node dist/apps/launcher/src/cli.js codex-account status /path/to/codex /path/to/private-account
```

Use the approved App Server executable and an approved AMD64 Host image containing the
compatible `codex exec-server` binary. Load the normal [Host policy](../host/README.md)
before running the qualification below. It opens three workers through the same private launcher broker,
checks each worker's tool inventory, and exercises cancellation
while the trusted server refreshes its managed login. Make sure the selected model
is enabled for the qualification account.

```sh
ARCNEXUS_APP_SERVER_EXECUTABLE=/path/to/codex \
ARCNEXUS_APP_SERVER_ACCOUNT=/path/to/private-account \
ARCNEXUS_APP_SERVER_HOST_IMAGE=approved-host-image \
ARCNEXUS_APP_SERVER_MODEL=supported-model \
node --test dist/apps/launcher/tests/integration/app-server-account.test.js
```

This test qualifies the App Server account and executor boundary. The hosted rollout
also needs an isolated PostgreSQL exercise of receipt scheduling, approval resume,
and launcher restart.
