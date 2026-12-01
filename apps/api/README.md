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
gateway with a protected staging publisher and a Host GitHub App credential
that can update the contributor branch. Leave the field absent for projects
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

## Protected staging publisher

The internal publisher is opt-in for independently hosted task receipts.
Configure `ARC_STAGING_PUBLISHER_CONFIG_FILE` on the API service with these fields.

| Setting                                                    | Trusted value                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `remote`, `target`                                         | Authorized canonical GitHub repository URL and the literal staging branch name `staging`.                                            |
| `publisherApp`                                             | Numeric ID of the dedicated GitHub App used only by the publisher.                                                                   |
| `writerRuleset`, `verificationRuleset`, `otherRefsRuleset` | Numeric IDs of the three active repository branch rulesets described below.                                                          |
| `appKeyFile`                                               | API-only file for the publisher App private key.                                                                                     |
| `workerTokenFile`                                          | File containing the independent internal gateway transport credential. Only this credential is shared with a trusted Host transport. |

Install the publisher App on the selected repository with **Contents: Read and
write**, **Pull requests: Read-only**, and **Administration: Read and write**.
Keep its private key on the trusted API service. The API mints separate temporary
tokens for the merge and the rules checks. It uses the Administration token only
for GET requests because GitHub exposes the ruleset bypass list only to
credentials with ruleset write access. The merge token has only Contents write
and Pull requests read access. Use a different GitHub App for normal Host Git
and PR activity. [GitHub rulesets REST API](https://docs.github.com/en/rest/repos/rules)

The three separately configured rulesets must be active and repository-owned.

- The **staging writer** ruleset targets exactly `refs/heads/staging`. It
  restricts updates and deletions, with upstream fetch-and-merge disabled.
  Its sole bypass actor is the publisher App in For pull requests only mode.
- The **staging verification** ruleset targets exactly `refs/heads/staging`.
  It requires a PR, has an empty bypass list, and sets the approving review
  count to zero for ArcNexus-managed staging. The recorded ArcNexus independent
  verdict is mandatory. Honor any configured GitHub review hold or request
  for changes. Direct squash must be enabled and permitted by the staging
  rules. Every required status context from effective rulesets or classic
  branch protection must also run on the integrated commit. The publisher
  does not use a merge queue.
- The **other branch writers** ruleset includes all branches (`~ALL`) and
  excludes only `refs/heads/staging`. It restricts updates with upstream
  fetch-and-merge disabled. Configure the contributor teams or users and
  ordinary Host Apps as explicit permitted actors where needed. The publisher
  App cannot appear in the bypass list. The proof rejects generic repository
  and administrator roles here so it can establish that the publisher App
  cannot merge a retargeted PR into another branch. [Ruleset bypass permissions](https://docs.github.com/en/enterprise-cloud@latest/organizations/managing-organization-settings/creating-rulesets-for-repositories-in-your-organization)

Bind the launcher to the private API endpoint `/internal/staging-publisher`
and the matching worker transport credential. The endpoint also requires
an active receipt, the recorded accepted candidate and a one-shot
PostgreSQL dispatch claim on the retained staging fence. Keep governance
credentials separate from the transport token and use a private service network,
with HTTPS for a connection crossing hosts. The publisher verifies the
current policy and exact PR and staging identities before asking GitHub to
squash the verified PR head. The all-other-branches rule covers a retarget
after the last PR read, because GitHub's synchronous merge endpoint pins the
head SHA but does not accept an expected target ref. [GitHub PR merge API](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2026-03-10#merge-a-pull-request)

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
