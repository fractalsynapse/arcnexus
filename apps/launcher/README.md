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

### Host Docker access for development Compose

The launcher mounts the local Docker socket, Docker CLI and Compose plugins into
the Host container, adds the socket group, and sets `DOCKER_HOST`. The Host then
owns the development Compose project declared by the project catalog and starts
one isolated project per milestone from its candidate worktree. The project
image is built from that worktree; migrations and health readiness run through
the Compose service start/restart path.

Assignments no longer accept `testStack`, `postgresqlImage`, or assembly
configuration. Those fields are rejected by the strict assignment schema; the
test-stack VM, private PostgreSQL socket, predecessor mount and assembly worker
are removed. A check declared with `service: <name>` runs through the scoped
development Compose project instead.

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
