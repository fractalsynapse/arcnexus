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
connected launcher and manual starts use the same saved value. The
default is three. A free worker slot takes the next ready receipt. The
launcher reconciles existing workers after reconnect and retains a failed
worker's slot for recovery of its receipt. A successful exit releases the
slot after the Host has settled the receipt or saved its durable hold.

Legacy Codex execution still needs approved local credentials for each
concurrent worker. The worker count defines scheduling capacity independently
of how credentials are provisioned.

The launcher uses Linux `flock` (from util-linux) to serialize admissions when a
connection is replaced. It observes Docker occupancy before admitting work.

A Host that uses a separately configured staging publisher takes the trusted
assignment field `"stagingPublisher":{"url":"http://api/internal/staging-publisher","tokenFile":"/private/worker-token"}`.
The private transport token is mounted read-only. The staging publisher retains
its GitHub credentials on its own side of that connection.

### Managed App Server workers

Set `"appServer": true` on a locally approved assignment to select the shared
App Server for its exact workflow receipts. Set `ARC_LAUNCHER_CODEX_EXECUTABLE`
and `ARC_LAUNCHER_CODEX_HOME` on the launcher service. Sign in once with
`codex-account login` before connecting. The process owns the private managed
account. Each worker mounts its own checkout, state, and broker sockets. Worker
tool and executor calls use separate capabilities. Legacy assignments continue
to use their configured `codex exec` credentials.

Enable the managed assignment after its live Host qualification. Drain active
or held receipts on the existing binding before switching a project, so that
retained evidence and its authorizing runtime still match. A failed start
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

This test qualifies the App Server account and executor boundary. The hosted rollout
also needs an isolated PostgreSQL exercise of receipt scheduling, approval resume,
and launcher restart.
