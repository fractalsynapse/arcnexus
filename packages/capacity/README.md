# Capacity

Capacity maintains launcher enrollment, operator admission, credential revocation
and live presence. Operators use these decisions to distinguish a registered
launcher from one permitted to serve work. Consumers use the
[public service](src/index.ts); the [persisted schema](src/schema.ts) owns durable
registration state.

## Enrollment and operator decisions

`issue(operator)` returns a single-use enrollment code. `claim(code, info)` consumes
the code and creates a pending provider atomically, returning its `id` and `token`.
An unavailable or already consumed code is refused. Persistent records contain
code and token digests, not the returned secrets. Deliver credentials through the
intended enrollment response; do not copy them into source or logs.

`list(operator)` returns only that operator's providers, with `id`, `name`,
`platform`, durable `state` and current `online` presence. `decide(operator, id,
state)` admits a pending provider or revokes a pending or admitted provider.
A foreign identity or unavailable transition is refused. Revoked identities cannot
be readmitted through this operation. Revocation also closes active presence.

`authenticate(id, token)` returns the provider fields for a matching non-revoked
credential, or no provider. A recognized pending credential is not admission.
`connect(id, token)` requires an admitted credential and returns a connection
lifetime with `signal` and `close`, or no connection. Replacing a connection ends
the old lifetime; closing the old lifetime does not close its replacement.
Disconnection changes presence without removing durable admission.

## Admission fact for Platform

`admittedProvider(database, operator, id)` returns whether the operator owns that
provider and its durable state is `admitted`. Pending, revoked, unknown and
foreign identities return false. An admitted disconnected provider still returns
true: connectivity cannot grant or revoke durable permission.

[Platform](../platform/src/index.ts) consumes this public fact when authorizing
workflow-request creation for a configured project provider. The fact does not
select compatible capacity, create a provider registry, admit an execution or
grant a project writer. Launcher owns
[local credentials and runtime configuration](../../apps/launcher/README.md).
[Coordination](../coordination/README.md), Host and Workflow retain execution
admission and lifecycle authority.

For `809-capacity-admission-declaration-public`, reuse this existing boundary.
Validation must distinguish durable admission from pending, revoked, foreign and
presence-only observations, including admission across disconnection. Source
inspection establishes the available interface; isolated persisted-state checks,
assembled consumer verification and deployed observations are separate evidence.
The retained supplier answer and historical receipts remain provenance, with
fresh applicable checks required for the current candidate.
