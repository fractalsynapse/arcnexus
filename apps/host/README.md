# Isolated hosted workflow setup

Start the [gateway review stack](../api/README.md), then migrate and cut over
a separate fixture checkout and journal. Use explicit provider fixtures for
isolated verification. Real-project activation requires the existing
[live qualification](../../docs/plans/self-development-mvp.md).

1. Load the repository's [AppArmor policy](../launcher/policy/arcnexus-host)
   on the Linux machine that runs Docker. The launcher ships the accompanying
   seccomp filter and selects the named AppArmor policy for each Host. Run
   these commands from the root of the trusted ArcNexus checkout on the Docker
   machine. If Docker uses a remote context, run them on the remote machine.

   ```sh
   sudo install -m 0644 apps/launcher/policy/arcnexus-host /etc/apparmor.d/arcnexus-host
   sudo apparmor_parser -r /etc/apparmor.d/arcnexus-host
   ```

   Check that the profile is active with `sudo aa-status`. Look for
   `arcnexus-host` in enforce mode. Reload the profile when an ArcNexus upgrade
   changes the policy file. The launcher runs with your normal user privileges.

2. Run the DB migration command as the setup role with
   `ARC_HOST_DB_PASSWORD_FILE` pointing to a private password file. Use
   the `arc_host` role and its password in the launcher's local database
   URI file. Set its host to the database address on the internal Docker
   network.
3. Build the [Host image](Dockerfile) from the platform image. Pass the
   approved Codex version as `ARC_CODEX_VERSION`. A derivative Dockerfile
   uses this Host image as its first base and may add project tooling.
   Record the exact base and resulting image IDs. To use a registry image,
   pin its digest and record the approved base and image IDs.
4. Import the bound project using its canonical remote. Mark its trusted
   gateway binding with `"hosted": true` and set `"provider"` to the
   admitted launcher's UUID. A revoked or unassigned provider blocks new
   submissions. To enable raw tool inspection, set
   `"evidence"` to the read-only evidence mount. Use the same absolute
   path inside the gateways as the recorded paths in the Host.
5. Build the local executable with
   `bun build --compile apps/launcher/src/cli.ts --outfile arcnexus-launcher`.
   Configure the API and MCP endpoints, register with an operator-issued
   code on stdin, and admit the provider in the Connection manager.
6. Run `arcnexus-launcher connect <assignments.json>`. The JSON array uses
   the [local assignment schema](../launcher/src/host-assignment.ts). Each
   entry binds the catalog project ID and canonical remote to local checkout,
   state, credentials, database URI, network and approved image. Specify
   `source` and `stagingBranch` once to accept exact requests from that branch.
   The launcher verifies the revision against GitHub and uses `checkout`
   as a path prefix for the pinned checkouts. A fixture can supply a fixed
   `revision` instead. Keep paths and credentials under the launcher's control.
   Use `start <assignment.json>` with a fixed revision to start a Host explicitly.

Use `arcnexus-launcher doctor` to verify the configured API and MCP
endpoints. When `source` names an existing verified local checkout, the launcher
copies its committed Git objects into an absent `checkout` and checks out the
pinned revision. The Host installs its Codex binding if the checkout has none.
Launch returns after the container passes its sandbox and database startup
checks.

For a fixture that uses real external providers, create a dedicated Docker
bridge ending in `_outbound` and set the trusted assignment's `egress` to its
name. The Host also joins its internal data network. Scope any outbound firewall
rules to the trusted provider endpoints. Project checks use a separate network
namespace regardless of the Host's egress network.

Set the optional `github` assignment to
`{"appId":"<client-id>","privateKeyFile":"/private/host-app.pem"}` to
authenticate GitHub operations. Use a private file outside the project and
install the App on the approved targets. The Host obtains repository-scoped
tokens and supplies them to Git and GitHub CLI. Keep gateway read tokens and
the Host's publication key on their respective trusted mounts.

The Host holds its journal lane until committed completion or trusted
reconciliation. Restarting the same scoped container lets its new init
process reconcile the former process and resume retained work. A new staging
revision can replace an idle Host for the same project and approved image.
Image changes require separate operator approval. A subprocess and its optional project check scripts use
the Host's existing confinement rules. The [runtime policy](../launcher/policy/README.md)
requires AppArmor ABI 5.0 and a Docker Engine with seccomp enabled. The Host
probes the actual overlay and namespace isolation before claiming requests.
Replace earlier Host containers with the rebuilt image and launcher to adopt
the new policy.

Use the [gateway's GitHub App binding](../api/README.md#managed-project-bindings)
for private managed reads. Run the launcher under a service manager with
restart on failure. A closed or failed assignment stream exits nonzero so
the service can reconnect and reread the pending assignment. API, Web and
launcher stream logs share a connection ID and omit stream contents and secrets.

## Independent hosted tasks

An assignment notice for an explicit hosted task pins a durable request as well
as its revision. Its Host claims only that request and releases the Worker on
completion or a retained answer gate. Standalone and project-exclusive
workflows retain their existing serial admission.

To contribute parallel capacity, configure `parallelCredentials` in the local
assignment as an array of independently authenticated private Codex homes.
The launcher leases a home to one Host process at a time. Authenticate
independent sessions directly in those homes and reserve them for the launcher.
Without a separate pool, the launcher can use the existing private Codex home
once it is authenticated directly and available. Drain a running legacy Host
and remove its stopped container before reusing its home for pinned assignments.
If a pinned Host stops before settlement, its home remains available for
recovery of that exact receipt.
Each independent request receives a private checkout and state path. The
gateway evidence mount must include the project state root and its receipt
subdirectories.
