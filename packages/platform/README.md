# Platform trust composition

Platform maintainers and gateway operators use this boundary to determine whether
a request has an authorized source and whether hosted work is eligible.
The public entry is [openPlatform](src/index.ts); API and MCP supply their
protocol handling around the same composed scope.

## Operator, source and resources

The trusted composition supplies the operator token and a
[bindings file](src/bindings.ts). Bearer authentication resolves the configured
operator, then Catalog resolves that operator's selected project. Request fields
cannot supply directories, credentials or native executable bindings. Repository
verification checks the configured remote against the bound checkout; a changed
remote is refused. Git transport and credential policy remain with
[Collaboration](../collaboration/contract.md).

The platform scope contains `projects` and UI preferences. Project resources use
the selected Catalog identity. Their schemas and handlers belong to the
registered owners; Platform supplies authorization through Data rather than
maintaining copies of their records. See [Catalog's public registration](../catalog/src/index.ts)
and [Data's public entry](../data/src/index.ts).

Source reads capture the selected exact revision. Planner and Architecture reads
may use another exact revision only when Coordination authorizes that project's
retained execution revision for the corresponding phase. Refreshing Catalog does
not retarget those historical reads. Managed source retrieval retains the exact
requested commit rather than substituting the latest checkout.

Operation evidence requires configured absolute evidence roots mounted into the
gateway environment. Its owner resolves artifacts within those roots. A readable
project does not grant arbitrary host-file access. Missing bindings, missing
catalog setup and unavailable revisions remain explicit diagnostics; an unrelated
checkout or fallback store cannot satisfy them.

## Hosted eligibility and assignment

Hosted request creation requires the trusted project's hosted setting and assigned
provider. Platform consumes [Capacity's public admission fact](../capacity/src/index.ts)
for the configured operator and provider, including durable revocation. Enrollment,
credentials and admission decisions remain with Capacity. Request data cannot
select a different provider.

[Host assignment notices](src/host-assignments.ts) route persisted requests only
for remotes assigned by trusted configuration. They do not establish a launcher's
runtime image identity. Commands, Host, Launcher, Coordination and Workflow retain
execution admission, runtime assignment, fenced ownership and recovery through
their public boundaries. Eligibility and successful resource reads do not prove
that hosted execution ran.

## Compatible-capacity consumer handoff

Coordination and dispatcher maintainers need compatibility facts before choosing
eligible work. Discovery order never supplies priority: durable eligibility,
ordering, claims and recovery remain with
[Coordination](../coordination/contract.md). This handoff supplies observations,
not permission to bypass its current admission rules.

### Existing public observations

The [Platform entry](src/index.ts) returns
`resolveAdmission(request, selection)` and
`validateAdmission(request, observation)`. The exported `AssignmentAdmission`
selection names operator, provider, Catalog project, remote, receipt, exact revision
and runtime image/base. A successful resolution returns those verified identity
facts. Validation returns a boolean and re-reads authority rather than trusting a
previous successful observation.

The resolver requires the authenticated configured operator, its live Catalog
selection, matching remote, hosted binding and configured provider, and
[Capacity's](../capacity/src/index.ts) durable
`admittedProvider(database, operator, provider)` fact. A trusted composition
`assignment` resolver must return the matching Launcher `HostAssignment`;
project, remote, request, revision and approved image/base must match. The persisted
receipt must remain queued or running at that revision, with any persisted runtime
matching the assignment. Bound source capture must resolve that exact revision.
Catalog refresh cannot substitute a newer pin.

A failed identity or admission comparison returns `undefined` from resolution
and `false` from validation. Missing trusted assignment resolution also refuses.
Source, configuration and database failures can reject the call; consumers must
preserve those diagnostics rather than interpreting them as available capacity.
These calls do not claim a receipt or mutate its runtime.

The exported `bindings(file)` exposes `hosted(remote)`, `provider(remote)`
and `assigned(provider)` from trusted configuration. Capacity's
`list(operator)` supplies provider identity, platform, admission state and online
presence; its name/id sorting is presentation order. Neither provider presence nor
admission alone proves runtime compatibility or an unoccupied worker.
`hostAssignments(provider, signal)` routes receipt notices for assigned remotes;
its notices cannot replace the trusted Launcher runtime assignment.

### Discovery before assignment

The public composition returns `resolveCapacity(request, selection)`. Exported
`CapacitySelection` names operator, project, remote and provider; exported
`CapacityFacts` returns those verified identities, the selected Catalog revision,
and literal `hosted: true` and `admitted: true` conditions. Each call checks
the configured operator credential, live Catalog selection, matching remote,
hosted binding, configured provider and Capacity admission, then captures the exact
selected source revision. No Launcher assignment or receipt is required.

Identity mismatches, missing/non-hosted bindings and pending, foreign or revoked
providers return `undefined`. Source, configuration and database failures reject
with their original diagnostics. Binding configuration is captured when opening
Platform; reopen it after deployment configuration changes. Catalog and admission
are re-read on each call. No receipt is claimed or changed.

These facts establish configured provider eligibility only. They do not establish
runtime image compatibility, online presence or an unoccupied worker. Use trusted
Launcher assignment and `resolveAdmission` for receipt/runtime validation.
Coordination retains durable eligibility and ordering; discovery order supplies
no priority, reservation or execution authority.

The [public installation regression](tests/unit/admission.test.ts) and
[PostgreSQL discovery regression](tests/integration/capacity.test.ts) exercise this
boundary, including discovery without assignments, identity substitutions,
binding changes, admission changes and unchanged persisted receipt state.
Actual PostgreSQL cases must run unskipped for database evidence; local checks,
browser observations, independent review, CI and live execution remain separate.

## Capacity-binding reconciliation intent

The retained Platform supplier is to preserve trusted binding, exact pinning,
revocation, assignment invalidation and historical-version assertions while
consuming Capacity's admission fact. The identity-transition fixture must establish
its local bare repository identity through the existing trusted public setup
before submitting a receipt. Seed and cut over that identity consistently across
Git, Catalog and trusted bindings. Do not change product transport policy to
accommodate fixture setup.

For `809-platform-capacity-binding-postgres`, Testing must inspect the complete
retained PostgreSQL 18.7 failure log and obtain a fresh observation with all five
Platform cases enabled and unskipped. Record the exact candidate and database
environment. A fixture setup error is not evidence of the intended behavioral
regression; a skipped suite is not database proof. If database injection is
unavailable, retain the named operator evidence prerequisite at Testing.

This is implementation and verification intent, not a claim that the retained
candidate or repaired fixture has passed. Isolated public-composition tests,
actual PostgreSQL observations, transport/browser integration, independent review,
staging CI, managed deployment and live hosted execution are separate evidence.
