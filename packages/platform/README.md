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
