# Isolated launcher downloads

Build the repository, create a local artifact directory, then run
`node dist/apps/launcher/src/build.js <artifact-directory> linux-x64` or
`node dist/apps/launcher/src/build.js <artifact-directory> linux-arm64`
from the repository root with Bun on the path. Each build stages the binary
and its SHA-256 checksum together. Use a new artifact directory for a new
deployment.

Mount the artifact directory read-only into the isolated API service and
point `ARC_LAUNCHER_ARTIFACTS` at that container path. The Connection manager
lists the Linux architectures and enables downloads for staged builds.
`GET /launcher-builds` advertises the available targets and checksums.

Builds for this release require a Linux host with Docker. Load the
[AppArmor policy](../host/README.md#isolated-hosted-workflow-setup) on the machine
running Docker before registering the launcher. The one-time installation uses
two shell commands. The same setup describes database and image configuration.

## Provider worker capacity

Pass a concurrency value to `configure <api-url> <mcp-url> [concurrency]`
to set the worker capacity across the provider's assigned projects. The
connected launcher uses that value. The default is three. A free worker slot takes the next ready receipt. The
launcher reconciles existing workers after reconnect and retains a failed
worker's slot for recovery of its receipt. A successful exit releases the
slot after the Host has settled the receipt or saved its durable hold.

The launcher uses Linux `flock` (from util-linux) to serialize admissions when a
connection is replaced. It observes Docker occupancy before admitting work.

A Host that uses a separately configured staging publisher takes the trusted
assignment field `"stagingPublisher":{"url":"http://api/internal/staging-publisher","tokenFile":"/private/worker-token"}`.
The private transport token is mounted read-only. The staging publisher retains
its GitHub credentials on its own side of that connection.

### Managed App Server workers

Launcher forwards the model reported at thread creation. The Host records it
alongside the requested model and closes the thread before starting a turn
if the provider omits or substitutes the requested identity.

The Launcher reserves the native conversation for each managed milestone under
its private account directory. The Host journals the returned thread ID before
inference. Recovery requires the original account, receipt, contribution and
native ID. Missing or uncertain continuity stops work. The Launcher verifies
the replacement executor and workspace before permitting a turn. Direct
account, thread restore and settings calls remain outside the worker protocol.

The launcher opens the shared App Server when it starts an assigned Host and releases
the account after its last worker finishes cleanup. An idle assignment stream leaves
the account available for another launcher. Set
`ARC_LAUNCHER_CODEX_EXECUTABLE` and `ARC_LAUNCHER_CODEX_HOME` on the launcher service. Sign in once with
`codex-account login` before connecting. The process owns the private managed
account. Each worker mounts its own checkout, state, and broker sockets. Worker
tool and executor calls use separate capabilities.

Drain active and held receipts before upgrading the launcher and worker image.
Remove any `credentials`, `seedCredentials` and `parallelCredentials` fields
from the trusted assignment and keep the signed-in account on the launcher. A failed start
records private diagnostics under the receipt's state directory. If the init
never reached claim readiness, its slot remains available for other receipts.
Reconnect the launcher after correcting the reported startup prerequisite.

### App Server account qualification

App Server qualification uses one launcher-owned managed ChatGPT account.
Create the account in a dedicated private directory outside project checkouts and
never put that directory in a worker mount. The launcher serializes access to this
account directory and keeps App Server on stdio. The `login` command uses a
device code. Use `browser-login` when the account requires a browser callback.

```sh
node dist/apps/launcher/src/cli.js codex-account login /path/to/codex /path/to/private-account
node dist/apps/launcher/src/cli.js codex-account status /path/to/codex /path/to/private-account
```

Use the approved App Server executable and an approved AMD64 Host image containing the
compatible `codex exec-server` binary. Load the normal [Host policy](../host/README.md)
before running the qualification below. It opens three workers through the same private launcher broker,
checks each worker's tool inventory, and exercises cancellation
while the trusted server refreshes its managed login. Make sure the selected model
is enabled for the qualification account.

```sh
ARCNEXUS_APP_SERVER_EXECUTABLE=/path/to/codex \
ARCNEXUS_APP_SERVER_ACCOUNT=/path/to/private-account \
ARCNEXUS_APP_SERVER_HOST_IMAGE=approved-host-image \
ARCNEXUS_APP_SERVER_MODEL=supported-model \
node --test dist/apps/launcher/tests/integration/app-server-account.test.js
```

For the live Shell and Data test, also set `ARCNEXUS_NATIVE_TESTS=1` and
`ARC_TEST_DATABASE_URL` to an isolated PostgreSQL test service with setup
privileges. The launcher must support the native Bash sandbox. Each worker
retrieves a unique marker from a separate source snapshot and project view.
The test checks the two-tool inventory and retirement of the reader logins.

This test qualifies the App Server account and executor boundary. The hosted rollout
also needs an isolated PostgreSQL exercise of receipt scheduling, approval resume,
and launcher restart.

### Compose test stacks

Set `testStack` in the provider's trusted project assignment. `compose` is
the repository-relative test Compose path. `images` maps names from the
manifest to immutable local Docker image IDs. If the manifest builds an
image, `builder` supplies the approved local BuildKit image ID. The optional
`npmRegistries` list grants the provider HTTPS npm registry origins.
Provision these images with the project's approved build or pull procedure
and read the IDs with `docker image inspect --format '{{.Id}}' <image>`.

```json
{
  "testStack": {
    "compose": "apps/host/compose.test.yaml",
    "builder": "<local BuildKit image ID>",
    "npmRegistries": ["https://registry.npmjs.org"],
    "images": {
      "postgres:18.7-bookworm": "<local PostgreSQL image ID>",
      "arcnexus-test-runner": "<local toolchain image ID>"
    }
  }
}
```

For a private verification check set the provider's `postgresqlImage` to
the same immutable ID as the database in the approved Compose specification.
The `x-verification-database` key names that service. The provider derives
a networkless verification profile from its image alone. Each assigned check
gets a clean data directory and a private socket in its milestone project.
This keeps developer changes and frozen predecessor data out of the proof.
A missing project or a mismatched pin stops the check before execution.

The manifest declares services, container commands, working directories,
environment values, dependencies, health checks, and private networks or
volumes. Long-form bind mounts may refer to read-only candidate paths
relative to the manifest. A service with an explicit working directory can
run an activity's declared command. For a service built from the candidate,
declare the local `build.context`, its `dockerfile`, and any build args,
target stage, and approved base contexts. For example,
`arc-tools: docker-image://arcnexus-test-runner` supplies the
`FROM arc-tools` base as a local OCI image layout. The provider uses the
approved builder's built-in Dockerfile frontend.

An additional context such as `arc-npm-inputs: npm-lock://package-lock.json`
selects a lockfile relative to the build context. The provider fetches exact
tarball URLs from its approved origins and verifies the lockfile integrity
before exposing the archives. It reuses verified archives within the receipt.
Redirects and requests outside the approved origins are refused. The
[runner Dockerfile](../host/Dockerfile.compose-runner) shows how a build can
mount these archives and populate its npm cache before running `npm ci --offline`.
An assignment with no registry approval uses an empty context and its
prewarmed offline toolchain cache.

A changed Dockerfile, context or dependency input rebuilds its service.
Keep each build context focused on the files that service needs. The
provider reuses unchanged image inputs and only installs a new Compose
configuration after its builds succeed. A granted restart restarts one
named service and waits for the stack to become ready. The provider
preserves other services and volumes.

For an upgrade check, the trusted assignment may include a
`testStack.predecessor` with `service`, `revision`, absolute local `archive`,
`sha256`, `lockfile`, `lockSha256`, and `entry`. Build the archive from that
exact Git commit with its locked dependencies. Include the executable build,
its dependencies, and the unchanged lockfile at the declared paths. The
Launcher checks the archive digest and both copies of the dependency lock
before mounting the build at `/arc/predecessor` read-only in the selected
service. The input applies only when the captured revision matches. A check
can read `ARC_TEST_PREDECESSOR` as JSON for the revision, archive SHA-256,
lock SHA-256, and absolute entry path. The provider also records this evidence
in the check transcript.

Use fixture credentials and a dedicated test environment. BuildKit builds
offline from the snapshot and approved images, with a builder and image
tags scoped to the receipt. Use vendored dependencies, approved npm archives
or a prewarmed toolchain image for package inputs. Compose declarations for published
ports, external volumes, host mounts, privileged settings and imported
environment files are refused. The provider collects the stack, builder
and task-local tags when the worker exits and reconciles retained
resources before replacing that worker.

### Optional loopback access

Use service DNS within a milestone. When a local client must reach a
development service, specify `loopback` under the trusted test stack
configuration, alongside `images`. Its `image` is the approved local digest
of an unprivileged TCP relay with a socat entry point. Its `targets` map
names the service and container ports, for example `{"app":[8080]}`.
This setting is independent of the worktree manifest. Docker selects a
loopback port for each target on a dedicated relay. Only the relay joins
the extra bridge. Application containers remain on the internal network.
The Service tool discovers the current mapping with `endpoint app`.
An unavailable mapping fails discovery. Omit the setting for private-only
projects. The integration suite accepts the relay digest through
`ARC_COMPOSE_TCP_IMAGE`.

## Supervised Linux connection

Run one provider connection per identity. For a user service, set absolute
paths for `ARC_NODE`, `ARC_LAUNCHER` (the built CLI JavaScript entry) and
`ARC_ASSIGNMENTS` in the private file `~/.config/arcnexus/launcher.env`.
Include the PATH needed by the approved deployment. Use the registered user's
existing account and credential files. Keep tokens out of the unit and journal.

Install [the user unit](arcnexus-launcher.service) under
`~/.config/systemd/user/`, run `systemctl --user daemon-reload` and start it
with `systemctl --user enable --now arcnexus-launcher`. Verify the admitted
provider through the operator application. Inspect exits with
`journalctl --user -u arcnexus-launcher`. Stop the unit explicitly before
switching provider identity. Operation beyond user logout requires the
administrator's existing user-manager provisioning.

A reconnect consumes the retained receipt through the normal provider stream.
The Host records an attempt before dispatch. A replacement writer can recover
the same unfinished supervised check only against its exact captured inputs.
The trusted supervisor seals complete output and the Launcher validates the
guest exit and transcript before cleanup. A private fixture assignment remains
bound to its own durable PostgreSQL result. Missing or inconsistent evidence
cannot satisfy a check. Deployment supervision must never reset an external
experiment clock.
