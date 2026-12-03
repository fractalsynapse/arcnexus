# Provider admission

Capacity's public service is for operators enrolling launchers and trusted consumers deciding whether a provider may supply compatibility or allocation observations. It does not grant project execution authority. The public entry is [src/index.ts](src/index.ts); persistence is declared in [src/schema.ts](src/schema.ts).

## Existing lifecycle

The owning operator calls `issue(operator)` and delivers the returned single-use code through the enrollment channel. `claim(code, { name, platform })` atomically consumes the code and creates a pending provider, returning its `id` and credential through the enrollment response. An unavailable or previously consumed code is refused. Only digests of codes and provider credentials are persisted. Never copy credentials into source, logs or observation records.

`list(operator)` returns that operator's providers with `id`, `name`, `platform`, durable `state` and process-local `online` presence. `decide(operator, id, state)` admits a pending provider or revokes a pending or admitted provider. A foreign operator, unavailable identity or invalid transition is refused. Revoked identities cannot be admitted again through this lifecycle; a new enrollment creates a new identity.

`authenticate(id, token)` recognizes pending and admitted credentials and returns provider identity and state without credential material. Recognition of a pending credential is not admission. `connect(id, token)` requires admitted state and returns a connection lifetime; replacing a connection ends the previous lifetime. Closing or losing a connection changes presence only. Revocation changes durable state and ends active presence. An online label cannot override pending or revoked state.

## Intended reusable admission declaration

The following boundary is implementation intent for the provider-facts prerequisite of #809. It is not yet exposed by the current service. Today, the public `admittedProvider(database, operator, id)` helper returns only a boolean; it does not supply attributable admission evidence.

The reusable public declaration must identify the owning operator and enrolled provider together as the admission identity. Its authority comes from Capacity's persisted admitted record, never from caller-supplied state, provider name, platform or presence. Under the current terminal-revocation lifecycle, the operator/provider pair identifies the durable admission: disconnection and reconnection preserve it, and replacement enrollment has a distinct provider identity. If a future lifecycle permits readmission or reassignment, that change must also distinguish the new admission from earlier observations.

A trusted consumer resolves the declaration for its expected operator and provider through Capacity's public service. Pending, foreign, missing and revoked identities produce no admission declaration. Validation of a retained declaration must recheck the same identity against current persisted admission; copying its fields is not validation. A prior successful resolution is historical evidence, not continuing authorization. Revocation invalidates the admission basis of downstream compatibility and allocation observations. Disconnection alone does not invalidate that durable basis, although connectivity and actual worker availability can independently prevent dispatch.

The public result contains only attributable admission identity. It must exclude enrollment codes, tokens and their digests. It does not claim compatibility, free capacity, reservation, occupancy or execution ownership. Consumers bind their own observations to this admission identity and reject them when current validation fails. A validation result alone does not fence a later competing allocation or a concurrent revocation; the assembled claim path must preserve that authority through its own public fencing protocol rather than treating an earlier snapshot as atomic authorization.

[Platform](../platform/src/index.ts) owns trusted project/provider bindings and assignment routing. [Launcher](../../apps/launcher/README.md) owns credential storage, runtime compatibility and actual worker occupancy. [Coordination](../coordination/contract.md), [Workflow](../workflow/contract.md) and [Host](../../apps/host/README.md) retain execution claims and their lifecycle. Those consumers compose Capacity admission with their own authority; Capacity does not start tasks or release their claims. This declaration can be implemented and verified before completed hosted orchestration, without adding a capacity limit.

## Evidence required

Public declaration coverage must distinguish an admitted operator/provider pair from pending, foreign, missing and revoked identities, exclude credential material, and show that retained identity cannot authorize facts after invalidation. Controlled observations can establish consumer handling of the declaration but cannot establish durable transitions.

Persisted behavioral coverage must use the real public Capacity service against isolated migrated state: issue and claim an enrollment, observe pending recognition without admission, admit through the owning operator, resolve and validate the attributable declaration, disconnect and retain admission, then revoke and reject both credentials and the retained declaration. Include foreign-operator decisions, repeated code claims and forbidden readmission. Reopening persisted state must preserve admission or revocation independently of process-local presence. These observations establish Capacity's boundary; actual Launcher/Platform allocation fencing and hosted execution remain separate assembled evidence.

This intent is grounded in captured staging `00ea3d9117dc6a3a484d82d03dbfda7798810987` and retained report `308-472-research.md`, SHA-256 `8e53f1bf8dd7f42c34fe75f84d8fe8305f4e88c9dc68466b9ef3bcf61084997b`. The current source exposes enrollment, authentication, admission and presence, but no attributable admission declaration. This document records intended behavior before implementation; it makes no deployment or behavioral verification claim.
