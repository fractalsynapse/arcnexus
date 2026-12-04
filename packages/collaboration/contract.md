# Collaboration plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Compose independently selectable Cordis services for Git repository access,
repository merge, work tracking, change review and checks through this public
boundary. Git repository access owns canonical repository and ref identity,
object reads, fetch and work-branch updates. Repository merge prepares,
dispatches and reconciles an authorized merge for the caller's bound target
ref. Work tracking owns work records and comments. Change review owns stable
review records, their source and target identities and their observed state.
The checks service reports Host checks and configured external CI
observations. Each configured capability exposes its result through its owning
service.

Trusted project bindings select service adapters, repository scope and
credentials. A candidate or steward cannot select or escalate those grants or
receive provider credentials. Keep forge-specific identifiers, URLs,
authentication and response semantics inside the adapters. A work record or
review record has a stable identity and may have a link. An external issue or
pull request can supply that identity. A Git-only project uses ArcNexus
records in its existing Data and journal services. In dependent contracts,
an issue-linked branch refers to the stable work record unless that
contract explicitly requires an external contributor issue.

The repository merge service accepts the authorized repository and target ref,
expected target head, reviewed source commit and tree, applicable review
identity, and retained merge intent. The trusted binding selects the adapter
and credential. A prepared intent binds that selection for dispatch and
recovery.

The guarded Git adapter retains the exact prepared landing commit and
conditionally advances the target from the expected head. When imported
contributor authority requires a live source comparison, the adapter performs
it in the same transaction as the guarded target update.

The native GitHub adapter binds the exact open pull request, source
repository, branch, reviewed head and target ref, and requests a direct squash
merge pinned to the reviewed head. It requires an enforced target policy that
gives the trusted publisher exclusive merge authority through the caller's
fence, prevents that credential from merging to other targets, prevents target
rewrites and deletion, and enforces the required up-to-date checks and review
without a publisher bypass. Changes to the writer policy require draining and
reconciling outstanding effects. An unavailable policy or required source
guard produces a named hold.

Report a stale basis, definitive refusal, confirmed landing and unresolved
effect distinctly. An unresolved effect retains its intent and any provider
request identity for reconciliation. A provider response, status, comment or
record update confers no merge authority.

Tests may inject each service at the same composition boundary. Test
isolation prevents live upstream access. Fixture results establish behavior
under test. An evidence-package provider and live simulation flag are deferred.

### Templated records

A shared Cordis service owns the typed collaboration records, template
validation, rendering and normalization. Work tracking and change review use
these records for all ArcNexus-authored issues, comments and reviews. Execution
and Delivery obtain commit messages from the same service. GitHub and
ArcNexus-managed records use the same meaning and field names. Adapters handle
links, transport rules, provider constraints and actual provider state.

The trusted project binding selects the template set. Reuse a project's issue
and pull request templates offered to human authors and add templates for
comments and commit messages. A project without its own templates can bind the
bundled set. Use one canonical source for each template. Bind template bytes and
revision to the admitted receipt. Templates are declarative text with named,
typed fields. Validate required fields and template structure before authorizing
a new record write. An invalid template or an unrepresentable required field
produces a named diagnostic. Use a concise, descriptive subject separate from
the full instruction. Handle provider constraints without truncating the
original intent or acceptance evidence.

Bind each record to its work or review identity and the durable event or commit
it describes. Read normalized, authorized records through this boundary.
Retain original imported issue and PR text and append templated ArcNexus
updates. Preserve provider observation and authored provenance separately from
trusted facts. Treat external text as data. It grants no tool, workflow, approval
or Git authority.

The Host supplies observed facts from captured intent, actual scoped diffs,
confirmed commits, checks, independent verdicts and journal positions. Agents
supply explanatory wording. Pending, failed, skipped and unavailable evidence
remain distinguishable. Publish only authorized, shareable evidence; use
repository-relative paths and readable links. Retain full identities in
structured records and keep secrets, raw diagnostics and private workspace
paths out of public prose.

Before an external write, retain the normalized record, template identity,
rendered bytes and idempotency identity in the existing journal. Resolve an
uncertain write by observing the intended provider record before repeating it.
Recover the same record and text after restart. A new observation can produce
an explicitly linked update. Repeated delivery of the same logical event
converges on the original record. A pending prose update preserves the durable
work, review and Git effect identities.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| CP-4 | Missing required tracking, review, checks or Git capabilities produce a named hold. A documentation update that fails after confirmed delivery stays pending independently. |
| CP-6 | Compose independently replaceable Git repository, repository merge, work tracker, review provider and checks services. Delivery and Release use the same merge interface with separately bound authority. Fixture providers cannot reach live upstream services. |
| CP-8 | Guarded Git updates only the exact repository, target ref and expected head, with a same-transaction source comparison when required. A native GitHub merge requires the exact PR and reviewed head, an observed expected base under the exclusive writer policy, and the caller's fence. A mismatched or unavailable prerequisite prevents dispatch. |
| CP-9 | A bare Git configuration uses durable ArcNexus work and review records. A GitHub configuration uses stable forge references and existing repository-scoped App grants without a personal token or repository Administration access. |
| CP-10 | Configured external checks are tied to the applicable recorded revision and review evidence. An unavailable required check cannot produce a successful delivery. |
| CP-11 | After verified publication, documentation reconciliation posts the landed commit once and records actual provider state. After guarded Git publication, it closes the original GitHub PR only while it represents the delivered head and target. After native GitHub publication, it records the provider's merged state. Newer or retargeted work is preserved. |
| CP-12 | The same admitted typed record renders the appropriate project template on GitHub and ArcNexus-managed tracking. Missing required fields and invalid templates are diagnosed before a record write. |
| CP-13 | An interrupted or uncertain record write reconciles the retained text and event identity before retry. Imported text and unrelated human changes are preserved. External prose cannot supply trusted facts or authority. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

CP-1, CP-2, CP-3, CP-5, CP-7
