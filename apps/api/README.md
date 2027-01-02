# Local gateway review

The root [Compose definition](../../compose.yaml) runs Web, API, MCP,
PostgreSQL and the one-shot DB setup job. The adapters accept an explicit
operator bearer credential and use distinct PostgreSQL roles with journal
read, catalog CRUD, and workflow receipt permissions. API also has
enrollment grants. DB setup applies migrations. The
[isolated Host](../host/README.md) owns execution and journal writes.

Use separate directories and credentials for this isolated review. Set
these variables in the Compose environment.

| Variable                     | Value                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARC_PLATFORM_REPOSITORIES`  | Host directory with committed fixture Git repositories. Compose mounts it at `/repositories`.                                                                    |
| `ARC_PLATFORM_BINDINGS_FILE` | Trusted local JSON file describing the review operator and repositories.                                                                                         |
| `ARC_PLATFORM_SECRETS`       | Directory with private `postgres`, `api`, `mcp`, and `operator` files. Generate separate values and make the files readable by the local container service user. |
| `ARC_WEB_PORT`               | Local browser port. The review defaults to 38648.                                                                                                                |
| `ARC_MCP_PORT`               | Local operator MCP port. The review defaults to 38649.                                                                                                           |

The bindings file maps a canonical remote to a container path. The
repository origin and captured architecture must match the configured
remote before import succeeds.

```json
{
  "operator": "review-operator",
  "projects": [
    {
      "remote": "https://github.com/arcnexus-fixtures/read-only.git",
      "directory": "/repositories/fixture"
    }
  ]
}
```

Run `docker compose up -d --build` at the repository root. Web serves its own
shell and proxies requests under `/api/` to API. The local Compose
frontend supplies the configured operator credential at the proxy.
Direct API calls use the bearer credential. To import a bound fixture,
send its canonical remote as the `remote` field.
The response supplies the project ID. The project endpoint exposes its
OpenAPI document at `/api/projects/{project}/openapi.json`. Connect an MCP
client with the same bearer credential at `/projects/{project}/mcp` on the
MCP port.

The review stack serves pinned Plan guide reads, outcome and metric projections,
and replay and live follow of retained PostgreSQL observations. A project binding’s
`evidence` accepts an absolute mount path or a list of paths for retained and live
Host artifacts. Mount each path read-only at its recorded location. A
registered launcher can use `connect` to keep its authorized presence active.

`GET /api/projects/{project}/plan-executions` lists retained Plan execution
references for that project, newest first. Select a reference by its execution
ID to fetch its outcome, metrics, tool counts, or event stream independently.

The platform CLI uses `ARC_API_URL`, `ARC_PROJECT_ID` and
`ARC_OPERATOR_TOKEN_FILE`. Include the Web proxy's `/api` prefix in the URL
when using that proxy. Use `arcnexus platform inspect <component> <activity>`
for captured Agent inspection. Use `arcnexus platform submit <request.json>`
to submit a JSON object with an operator-generated UUID in `id` and the
structured Commands arguments in `request`. For example, Plan takes
`{"command":"task_plan"}` as the request value. Use
`arcnexus platform receipt <id>` to inspect the result and
`arcnexus platform answer <id> <gate>` to submit an answer via stdin.
`arcnexus platform cancel <id>` requests cancellation.

### Focused Plan, Architect, and Run handoff

Use the feature issue as the work record across the three independent receipts.
Record the objective, acceptance criteria, and affected component boundaries.
Keep the exact receipt ID, execution ID, and admitted staging revision from
`read_workflow` for each phase. Replay the selected execution with
`read_execution_timeline` and record the decision event cursor. Read observed
tool inputs and results through `read_operation_evidence` under the same
project scope.

1. Submit `task_plan` with the focused `objective`. After its verified delivery,
   add the landed commit and objective ID to the issue. Use `read_objective` at
   that revision to obtain the accepted text.
2. Submit `architecture_update` with `feedback` carrying the issue reference,
   accepted objective text, acceptance criteria, Plan receipt, and any needed
   observations read through the gateway. Confirm each required supplier has
   executable work for its own boundary before its consumers. Read the exact
   batch through `read_architecture_proposal`. Record its identity, approval
   baseline, decision cursor, delivery receipt, and verified commit.
3. Submit `task_run` with an explicit `goal` carrying the same issue reference,
   accepted outcomes and checks, and the exact approved Architect decision and
   delivered revision. Record the Run receipt, independently verified candidate,
   and landed check evidence on the issue.

Use repository-relative source paths with their revisions, and evidence
references with their execution IDs and cursors. Include the relevant authorized
facts in the next request so its worker can act on the input after the previous
worker has exited. Approval and evidence access continue to be enforced by the
original scoped records.

The DB app supports `rehearse-import <project-directory> <journal-storage>`.
With `ARC_ISOLATED_REVIEW=1`, it also accepts
`cutover <project-directory> <journal-storage>`. Cutover fences that
checkout's SQLite store to the verified PostgreSQL deployment. A trusted
isolated project binding can enable hosted commands and select the admitted
provider UUID. See the [Host setup](../host/README.md) and
[architecture proposal](../../docs/plans/mockup/architecture-proposals/data-sdk-and-gateways.md).

## Submit an existing staging PR

A trusted gateway binding can set `contributorMaintainer` to the authenticated
operator ID for the bound repository. Enable this for a maintainer-controlled
gateway with a review provider and Git server that supports the atomic two-ref guard,
along with authorization to update the contributor branch. Leave the field absent for projects
without that grant. On GitHub, manually link one open issue from the same
repository to the PR in the Development sidebar. The PR must be open, ready
for review and target the configured staging branch.

Submit through the same platform CLI, REST or MCP workflow endpoint. Send the
PR number as a decimal string and its exact current GitHub head:

```json
{
  "id": "<request UUID>",
  "request": {
    "command": "task_run",
    "goal": "Review contributor pull request #17",
    "contributor": { "pr": "17", "head": "<full head SHA>" }
  }
}
```

The Host verifies the source and issue before it admits the imported bytes.
The same authorized head reuses its receipt. A contributor's own update requires
a new submission authorizing that exact head. A supported repair keeps the
existing issue, branch and PR, then repeats the affected checks and internal
ArcNexus review before staging publication.

## Browser command controls

The browser follows `GET /projects/{project}/live` with
`Accept: text/event-stream`. That project feed publishes the operator’s command
receipt and journal-change notices. On reconnect it sends the current receipt
and a journal notice, so the browser can replay the selected execution from
its last applied cursor. Projects advertise the feed through the
`X-ArcNexus-Project-Feed` header on `GET /projects`. Command snapshots and
execution-specific streams remain available to independent clients. The dock
uses the existing submission, answer and cancel routes. Refine submits one round.

## Managed project bindings

An isolated gateway binding can set `"managed": true` and declare an
absolute checkout path under a trusted writable directory. Mount the same
parent directory into API and MCP. The first import provisions the checkout.
A catalog refresh fetches and validates the new default-branch commit. The
cache keeps previously captured commits for pinned reads. When a file read
names an authorized captured or delivered revision missing from the cache, the
gateway fetches and retains that exact commit without moving the checkout's
HEAD or changing the catalog's selected revision.

For an unpublished Run held because staging had no check policy, an operator
can add `stagingRecovery` to that project's trusted binding. Set its `revision`
to the approved upstream staging commit and its `runtime.image` and
`runtime.base` to the exact approved SHA-256 image identities. The assigned
provider must have the matching runtime. Keep the original checkout history,
receipt, journal and checked workspace available.

Retry checks the current upstream head and evidence of the original hold.
A changed head or incompatible retained work requires reconciliation. A
replacement candidate needs fresh applicable checks and independent review.
Dispatched or landed publications retain their original reconciliation path.
A request cannot supply the deployment binding.

For GitHub App authentication, register a GitHub App with repository
**Contents** read access and install it on the selected repository. The
gateway binding uses the app's client ID and a mounted private key.

```json
{
  "remote": "https://github.com/fractalsynapse/arcnexus.git",
  "directory": "/managed/arcnexus",
  "managed": true,
  "github": {
    "id": "arcnexus-read",
    "appId": "<GitHub App client ID>",
    "privateKeyFile": "/run/github-secrets/arcnexus-read.pem"
  }
}
```

Mount the PEM read-only with private file permissions in API and MCP.
The gateway discovers the repository's installation and requests a
repository-scoped Contents read token during import, refresh, and a missing
revision fetch. The
catalog retains only the binding reference. A deployment with an existing
repository-scoped token file can use `github.tokenFile`. See
[GitHub App registration](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
and [installation authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation).

The isolated API can serve local [launcher artifacts](../launcher/README.md).
See [DB archive and restore](../db/README.md) to rehearse platform recovery.

## Fenced Git staging publisher

Hosted Git dispatch uses the live platform's control connection. A history
query on the panel connection must not delay work checkpoint confirmation.
The publisher still checks the retained request, worker and exact Git intent before writing.

Set `ARC_STAGING_PUBLISHER_CONFIG_FILE` in API to a trusted configuration file.
Use `kind: "github"` with `remote`, `target: "staging"`, `publisherApp`,
`appKeyFile`, and `workerTokenFile`. Install the App on the bound
repository and grant Contents write. The publisher uses a repository-scoped
Git token. Choose `kind: "bare"` with `remote`, `target: "staging"`,
`directory`, and `workerTokenFile` for a file URL resolving to the trusted
bare ref store. Repository permissions still govern whether a ref may advance.

Bind the launcher to the private API endpoint `/internal/staging-publisher`
with the matching worker transport credential. Use HTTPS across hosts.
Before becoming ready, each publisher-bound Host probes the same authenticated
endpoint. The API returns its repository, staging target, adapter and schema identity
without claiming a receipt or contacting Git. A missing or incompatible
response prevents that Host from taking work. Deploy compatible API and Host
images together when changing the publication protocol.

The endpoint claims the exact journaled receipt and Git intent before
updating the explicit staging ref. Guarded Git compares the reviewed staging
head atomically. The trusted bare binding also compares an imported contributor's
live source ref in the same transaction.

Set `mergePolicy` in the trusted `kind: "github"` configuration to select native
GitHub squash merges. The repository-scoped publisher App needs Contents write
and Pull requests read. The gateway checks the exact pull request author, head,
source branch, repository and staging ref. The Host and gateway verify the
selected adapter and dispatch schema before claim.

An operator records the numeric GitHub `repositoryId`, trusted `reviewActor`
bot login, and the `writer`, `gates` and `otherTargets` ruleset snapshots.
Each snapshot records the ruleset `id`, `updatedAt` from GitHub, and complete
`bypassActors` from the operator's authorized ruleset read. The gateway uses a
repository-scoped App token to verify the active rules and revisions at
dispatch. The token may omit bypass actors. A changed or unavailable snapshot
holds native publication. Drain workers and reconcile outstanding effects
before changing the selected adapter, publisher credential or writer policy.

The writer ruleset covers only staging and restricts branch updates. Its only
bypass is the publisher App in pull-request-only mode. The gate ruleset covers
staging, has no bypass, blocks deletion and history rewrites, and requires
squash PRs and up-to-date required checks. The other-target ruleset restricts
updates to every branch except staging and excludes the publisher App from
bypass. Keep the staging publisher unable to write any other existing target.
Imported contributor work requires a binding that offers the guarded Git source
transaction. The existing `kind: "github"` configuration without
`mergePolicy` continues to use guarded Git.

The gateway retains its native merge acknowledgment on the exact PostgreSQL
publication marker. A replacement Host can recover a known provider request ID
or definitive refusal after a lost reply. Successful publication still requires
the attributable PR merge and the exact landed Git object.

In the project's catalog, use `checks.staging` to name existing confined
operations that verify the landed commit. For example, a project could declare
`checks.staging: [staging-smoke]` after defining a network-disabled check named
`staging-smoke`. The Host loads this policy from the reviewed staging parent
and runs it inside a disposable checkout of the confirmed merge commit.
`checks.acceptance` still governs the candidate before merge. A project without
required external CI needs declared Host staging checks. Incomplete provider
policy or a failed landed check leaves the receipt held with its merge and
check evidence.

Apply the database migration during an authorized maintenance window after
draining active publication attempts and reconciling pending staging effects.
Enable the rules separately, and keep them stable while testing the scoped
execution. A publisher-bound Host uses the same fence for admitted standalone
Plan and Architect receipts. Architect delivery claims authority through the
active root and its independently reviewed delivery child. Complete existing
legacy continuations before changing the repository writer rules. Before live
rollout, prove the three rulesets, dedicated credentials, native protected merge
and integrated-commit CI against a disposable repository. Existing contributor
PR admission needs its own trusted binding.
