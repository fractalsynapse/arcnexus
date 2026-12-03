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
must execute database cases. The authority regressions additionally cover foreign
Catalog selection, sequential distinct receipts at one revision, persisted runtime
mismatch and Catalog advancement preserving the original pin. They remain
unexecuted database evidence here. Allocation fencing and dispatch orchestration
remain later accepted work; neither is claimed by the registration failure.

## Reconciliation on the current capture

The operator's complete source export and both logs are retained in run 319's
`319-3-clarification.json`. Source checkpoint
`7143ded0b9e5f3ace71a3a449db4d9a6dd1105ad`, tree
`83b4ba9715ac5c634e77b4319efce4da26b0b9f3`, and export digest
`2853835b41d53b5469413d8220569203d5ac3e8aa123dc07c727e74f9e9e1dc6`
identify the retained work. Its original PostgreSQL run failed four cases during
setup, before assertions: hosted state belonged to the old HTTPS remote.
The scratch success is diagnostic evidence, not a current candidate pass.

The restored fixture uses Capacity's current public service for enrollment.
After creating the direct bare remote, it admits that exact identity through
Coordination and cuts it over through DB's public setup before submitting a
receipt. The shared Host fixture has already migrated the disposable database.
Production transport policy is untouched. The historical source's absent
Capacity test helper and admission declaration are not imported.

Run 319's `319-59-owner-tests.log` records the current intended public red:
the installed composition lacks `resolveAdmission`. Four database cases skipped
without database injection; they establish no persistence evidence. Fresh
PostgreSQL 18.7 execution at this Testing position remains an operator evidence
prerequisite. Subsequent Implementation must export the typed assignment seam
and consume the current public `admittedProvider` recheck.

For identity acceptance, Launcher is the caller. Exact observation equality
rejects credentials or execution capabilities, selection and assignment mutations
reject self-comparison or cached success, persisted runtime mismatch rejects
trusting only the assignment, and Catalog advancement rejects substitution of
the latest revision. Cancellation distinguishes receipts at the same revision;
revocation, hosted disablement and foreign operator/provider checks reject stale
authorization. The database criterion additionally requires every case to run
without skips against the exact candidate and recorded environment.
