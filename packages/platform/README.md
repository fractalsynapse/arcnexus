# Trusted platform scope

Platform maintainers and Launcher consumers use the public entry
[src/index.ts](src/index.ts) to resolve a trusted operator and project before
using domain services. This document separates existing scope resolution from
the intended admission-binding prerequisite for hosted concurrency.

## Existing composition

`openPlatform` reads deployment bindings and authenticates the operator's bearer
credential. A successful `authenticate(request, project)` returns the configured
principal and a selectable Catalog project, or the platform scope. Request data
cannot select a different principal. Catalog verifies repository access through
the trusted repository binding; a project identifier or remote supplied by a
caller does not supply a checkout, secret or native execution capability.

Data dispatches owner registrations under that scope. The `projects` and UI
preferences resources are platform resources. Project settings, guide reads,
workflow requests, execution observations and operation evidence use project
scope. Platform composes these services rather than owning their records.
API and MCP adapters should consume this same public composition.

Bindings capture the exact requested source revision and check its repository
remote and catalog. Guide reads can use the selected revision or an authorized
retained execution revision; refreshing Catalog must not redirect a retained
receipt to new guide content. Operation evidence requires the trusted project's
declared evidence roots mounted at their configured paths. Missing repository,
provider, revision or evidence bindings must remain unavailable with a diagnostic;
request paths cannot widen those mounts. See [bindings](src/bindings.ts) for the
configuration and resolution rules, and [Host setup](../../apps/host/README.md)
for deployment prerequisites.

Hosted workflow-request creation currently requires hosted enablement and an
admitted provider selected by the trusted remote binding. Assignment discovery
routes that provider's assigned remotes through Catalog. Neither a successful
read nor assignment discovery grants execution ownership.

## Intended admission binding

The `809-platform-capacity-binding-public` contribution must expose a public
binding for Launcher's compatibility and occupancy producer before the later
Platform dispatcher contribution. The public entry now exposes `resolveAdmission(request, selection)` and
`validateAdmission(request, observation)`. Supply the trusted, re-readable
`assignment` resolver to `openPlatform`; without it admission is unavailable.
The binding composes
[Capacity's admission declaration](../capacity/README.md#reusable-admission-declaration)
with the existing operator, verified project and assigned provider, reusing the
existing provider pool and repository bindings. It must be usable without
completed Coordination dispatch orchestration.

A binding identifies the authenticated operator, Catalog project and canonical
remote, assigned admitted provider, exact receipt, pinned source revision and
runtime identity being assessed. The receipt and runtime come from trusted
assignment context; caller labels are selection inputs to validate, never
proof of that context. Distinguish receipts sharing a revision and runtimes
sharing a receipt. Return attributable identity without credentials, credential
digests, private paths or native capabilities. Do not infer compatibility or
available capacity from admission, provider name, platform or online presence.

Retained observations must be rejected if the operator or project no longer
resolves to the same trusted scope, hosted enablement or provider assignment
changes, Capacity admission is revoked or unavailable, or receipt, revision or
runtime differs. Current validation must re-resolve the relevant authorities;
copied identity fields and a prior successful resolution do not establish
continuing validity. A newer Catalog selection cannot silently substitute its
revision for the exact receipt pin. Disconnection alone preserves Capacity's
durable admission, while Launcher can independently find the worker unavailable.

[Launcher](../../apps/launcher/README.md) owns runtime compatibility and actual
worker occupancy. [Coordination](../coordination/contract.md),
[Commands](../commands/contract.md) and [Host](../../apps/host/README.md) retain
execution admission, fencing and recovery. This binding supplies observation
identity, not reservation or execution authority. The assembled allocation path
must fence later claims against competing allocation and invalidation; an earlier
Platform validation is not an atomic claim. Preserve the later dispatcher work
and its accepted dependencies rather than absorbing orchestration here.

## Public evidence to obtain

Use non-secret fixtures with distinct operators, Catalog projects and assigned
providers. Exercise the composed public boundary with a real Capacity admission
declaration and trusted assignment context. A valid exact pin must return its
attributable identity. Foreign, missing, pending, revoked and unassigned providers,
a different operator or project, changed assignment or hosted enablement, and
changed receipt, revision or runtime must fail. Retain a successful observation,
change each relevant authority, and demonstrate rejection on revalidation.
Assert that the result excludes credentials and grants no execution capability.
These regressions can precede completed dispatch; actual allocation fencing and
hosted execution require separate assembled evidence.

This intent is based on captured staging
`00ea3d9117dc6a3a484d82d03dbfda7798810987`, current Platform public composition and
Capacity's public `resolveAdmission`/`validateAdmission` declaration. Retained
report `308-472-research.md` (SHA-256
`8e53f1bf8dd7f42c34fe75f84d8fe8305f4e88c9dc68466b9ef3bcf61084997b`)
identifies the producer/composition gap; its historical absence of a Capacity
declaration is superseded by the current Capacity contribution. Source inspection
supports the existing behavior described here. The intended binding, public
regressions and qualified real-project operation remain subsequent evidence;
this documentation does not claim their implementation or delivery.
