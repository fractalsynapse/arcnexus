# Local capacity observations for hosted admission

## Purpose and status

Platform needs Launcher facts to distinguish locally compatible free capacity,
occupied capacity and unsettled workers before hosted admission. This is the
implementation intent for #809, milestone
`809-launcher-capacity-observations`, under captured architecture
`a9734184e4c59b1be56214f449122641c4077342`. It is not a report of
implemented admission ordering or demonstrated production execution.

Launcher supplies observations through its public [entry](src/index.ts).
Capacity owns provider admission; Platform owns trusted project routing; Host
owns startup and execution; Coordination owns transactional admission. An
observation grants no scheduling, claim, execution or publication authority.
Use the existing local runtime and Capacity services, without another scheduler,
pool, timeout, capacity default or quantitative limit.

## Existing operator path

The executable accepts `configure <api-url> <mcp-url> [concurrency]`,
`register` (registration code on stdin), `status` and
`connect [assignments.json]`. In [settings](src/settings.ts),
`ARC_API_URL` and `ARC_MCP_URL` override their saved endpoints.
The provider identity is bound to the normalized API endpoint; switching that
endpoint requires the corresponding identity, rather than reusing another
platform's credential.

Configuration and identity are stored under
`XDG_CONFIG_HOME/arcnexus/launcher`, or the user's
`.config/arcnexus/launcher` directory. Keep this directory, database credentials,
publisher tokens and the managed account outside the checkout and sample output.
The [connection](src/connection.ts) sends the provider credential for status and
connection authentication. Enrollment returns a pending identity; pending is not
admission, and an online connection is not proof of a compatible free worker.

An assignment notice identifies `project`, exact `revision`, receipt `id`,
and optional `state` and `parallel`. It supplies no local path, image or command.
[Assignment resolution](src/assignments.ts) matches locally trusted configuration
by project/revision, or captures an approved staging configuration at the offered
revision. [Host assignment schemas](src/host-assignment.ts) remain canonical for
the actual input shapes. Approved image/base identities, checkout, retained
state, networks and credential references come from local configuration.

## Required observation semantics

The public observation must bind the authenticated provider, assigned project,
exact receipt and pinned source revision/runtime to a current observation
identity. Runtime means the approved image and base identities, not a mutable
image name. Local assignment identity must change when the trusted binding
changes, without exposing its private configuration or credentials.

For each relevant receipt, distinguish these facts:

- **Compatible free capacity:** the locally approved assignment matches the
  offered project, pinned revision and runtime, and current inspected occupancy
  permits new work under the existing configured capacity.
- **Occupied capacity:** identify the actual worker/container and its provider,
  project, receipt and pinned revision/runtime. A running worker consumes its
  slot; its existence does not authorize another receipt to reuse it.
- **Unsettled capacity:** a stopped worker whose release is not established
  retains occupancy for reconciliation. Missing or inconsistent identity is
  uncertainty, not evidence of free capacity.
- **Exact continuation:** identify the existing worker belonging to this exact
  provider/project/receipt and matching assignment/runtime. Its reserved slot is
  distinguishable from a free slot offered to new discretionary work.
- **Incompatible or unavailable assignment:** report the mismatch or unavailable
  prerequisite explicitly. Do not substitute another configured project, image,
  credential or revision.

The producer must use actual local inspection, not caller assertions or
presence. Bind observation identity to the inspected occupancy and trusted
assignment capture so unchanged and changed observations are distinguishable.
A consumer must not treat an old observation as current after reconnect,
assignment/runtime change, worker start, exit, replacement or reconciliation.
Reobserve before relying on capacity; elapsed time cannot establish freshness
or release. A read is not a reservation: preserve dispatch serialization and
revalidate mutable local facts before a runtime effect. Platform and admission
must likewise validate their current provider/project/receipt binding rather
than trusting a detached observation.

[ReceiptHosts](src/receipt-hosts.ts) and the provider dispatch lock retain local
serialization. [The runtime](src/host-runtime.ts) currently counts running or
unreleased containers and credits an existing slot to its exact receipt.
Its final start/reuse path checks the actual image, assignment binding,
provider/project/request labels and confinement policy before touching the
worker. The observation contribution must preserve those checks and retained
state. Online presence, an elapsed interval or an arbitrary successful process
exit is not independent proof that Host settled a receipt or saved its hold.
Changed images require the existing [drain and runtime procedure](README.md#managed-app-server-workers).

## Public handoff and evidence obligations

Current public exports are `hostAssignmentSchema`, `HostAssignment`,
`startHost`, `endpoint`, `Identity` and `launcherPlugin` in
[src/index.ts](src/index.ts). The Cordis service exposes enrollment, status,
connection and doctor. There is not yet a public capacity-observation declaration.
Internal `occupiedProviderHosts` returns only container ID/running state;
`availableManagedHost` returns availability/existing ID. Neither is a complete
public compatibility or freshness contract, and Platform must not import private
configuration to fill that gap.

Testing and Implementation must return the canonical exported declaration and
producer entry, complete observation and invalidation rules, contract-shaped
fixtures, and actual retained check results to Platform. Keep the fixture shape
identical to that declaration and use generic identities without live secrets.
Fixtures permit Platform development before hosted ordering or production
Workflow yield is complete; they do not prove actual producer behavior.

Public regressions must distinguish free, occupied and unsettled states;
exact continuation from a different receipt; incompatible project/revision/runtime;
changed assignment and stale observation; and reconnect/reconciliation.
Exercise the actual producer against controlled runtime inspection, preserving
dispatch serialization and trusted image/configuration selection. The existing
[capacity tests](tests/unit/provider-capacity.test.ts) and
[receipt lifecycle tests](tests/unit/receipt-hosts.test.ts) characterize local
slot reuse and recovery, but are not evidence for the missing public bridge.
This documentation activity runs no executable checks and claims no new pass.

The originating retained report is `290-1250-research.md`
(SHA-256 `ab71ed69d4ecd892aa13f3864b0b4b3ff7bb7e304d9a8abdeb3a7806f504d173`),
read through the host evidence interface. It identifies the producer/consumer
gap; it is static research, not PostgreSQL or managed-provider execution proof.
Source walkthroughs here use the captured worktree before this milestone's
behavioral implementation.

Platform still must compose authenticated routing and current Launcher facts
with Capacity admission and the Host/Coordination handshake. Coordination must
establish canonical eligibility and ordering before worker consumption and
revalidate at claim. Workflow retains cooperative boundary selection. These are
integration obligations, not prerequisites to Launcher contract fixtures.
Candidate PostgreSQL, browser receipt acceptance, migration composition,
independent review and required CI belong before staging integration. The
explicit managed-provider demonstration belongs after landing; #810 remains the
later live consumer. Neither this note nor a fixture claims those outcomes.
