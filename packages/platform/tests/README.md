# Admission binding regression design

Criterion `809-platform-capacity-binding-public` targets Launcher as the real
consumer of Platform's observation boundary. The proposed `assignment` option is
trusted application composition, separate from the request and selection.
Implementation must export and type this seam; the fixture's structural
intersection only allows Testing to compile before that addition.

The unit regression installs the actual Platform plugin composition and requires
public resolution and revalidation functions. It uses an unconnected PostgreSQL
client only for registration, which performs no queries. It proves availability,
not authentication, persistence or runtime binding.

The integration regression reuses the committed Host workflow fixture, real
PostgreSQL migrations and SQLite cutover, Catalog verification, Capacity enrollment
and persisted WorkflowRequests. It supplies an independently retained Launcher
HostAssignment through the composition callback. No Host is started.

Exact deep equality rejects credential leakage, extra execution methods and
identity substitution. Changed selection fields reject trusting caller labels;
changed assignment fields and removal reject cached success or self-comparison.
Image and base changes are separate assertions. Reopening after deployment
changes tests current authority without pretending an existing binding watches
its file. Provider revocation tests persisted admission, and an unchanged queued
receipt with null runtime demonstrates that observation acquired no execution
ownership or runtime pin.

Database cases require `ARC_TEST_DATABASE_URL`. A skipped integration case is
neither intended red nor persistence proof. The registration assertion can
establish the missing public-boundary red independently; assembled verification
must execute database cases and remaining cross-project, same-revision distinct
receipt, persisted runtime, catalog advancement and allocation-fencing evidence.
These latter scenarios remain explicit evidence gaps, not claims made by the
registration failure. Dispatch orchestration remains later accepted work.
