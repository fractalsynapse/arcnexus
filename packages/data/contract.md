# Data SDK

Stage · **Proposed**.

The Data plugin exposes model operations contributed by trusted owning
plugins. Each resource has one registration. Its operations own their input
and output schemas. Trusted callers attach an authenticated principal and
verified project scope. One authorization decision governs discovery and
invocation. Model handlers receive validated input and retain responsibility
for domain authority and persistence.

An adapter can invoke a known operation through its typed resource definition
or use a runtime resource and operation name with the same validation path.
HTTP and MCP descriptions derive from the declared schemas. Removing a
registration removes its discovery entry and runtime method.

Coordination registers the Plan and Architect execution reads against the
canonical journal. Each phase has scoped history and separate metrics, tool
frequency, token history and outcome reads. Phase-specific context and event
reads require a run recorded for that phase. Resumed attempts reuse the logical
execution identity and retain the recorded history.

## Agent analytics

Use the [Execution](../execution/contract.md) agent protocol. Keep authenticated
application services separate. Index authorized parsers, logical relations,
fields, types, meanings and relationships. Resolve the same authority for
discovery and every query. The SQL adapter admits read-only analytical queries
over approved PostgreSQL views and functions with independent database
enforcement. Deny writes, privilege changes, side effects and access to
unapproved objects or other projects. Only trusted services mutate records.

Expose authorized execution, assignment, conversation, usage, profile,
handoff, repair, change, checkpoint, verification, observation, evidence,
proposal, decision, landing, effect and architectural history. Preserve source
identities, complete evidence and unknown measurements. Reuse owner projections
and keep the physical schema private.

## Acceptance scenarios

| ID | Observable result |
| --- | --- |
| DATA-1 | An authorized cross-relation query reproduces retained activity costs and checks, preserves unknowns and traces results to original observations after worker replacement. |
| DATA-2 | Discovery omits unauthorized relations. Both admission and the database independently prevent mutation and cross-project access, including indirect effects. |
| DATA-3 | Changing an approved parser or relation leaves the agent tool signature stable. Web, API and authenticated operator services retain their scoped behavior. |

See the [gateway proposal](../../docs/plans/mockup/architecture-proposals/data-sdk-and-gateways.md)
and the [Commands contract](../commands/contract.md).
