# Collaboration plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Compose independently selectable Cordis services for Git repository access,
work tracking, change review and checks through this public boundary. Git
repository access owns canonical repository and ref identity, object reads,
fetch, branch updates and conditional staging publication. Work tracking owns
work records and comments. Change review owns stable review records, their
source and target identities and their observed state. The checks service
reports Host checks and configured external CI observations. Each configured
capability exposes its result through its owning service.

Trusted project bindings select service adapters, repository scope and
credentials. A candidate or steward cannot select or escalate those grants or
receive provider credentials. Keep forge-specific identifiers, URLs,
authentication and response semantics inside the adapters. A work record or
review record has a stable identity and may have a link. An external issue or
pull request can supply that identity. A Git-only project uses ArcNexus
records in its existing Data and journal services. In dependent contracts,
an issue-linked branch refers to the stable work record unless that
contract explicitly requires an external contributor issue.

The Git write capability accepts the exact reviewed source, expected target
head and prepared landing commit for an authorized effect. It must
conditionally update the exact target ref and support a same-transaction
source-ref comparison when the imported contributor authority requires one.
Report stale, definitive refusal, confirmed publication and uncertainty
distinctly. Observe actual checks and reviews and report a missing required
capability as unavailable. No provider status, comment or record update
authorizes a Git effect.

Tests may inject each service at the same composition boundary. Test
isolation prevents live upstream access. Fixture results establish behavior
under test. An evidence-package provider and live simulation flag are deferred.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| CP-4 | Missing required tracking, review, checks or Git capabilities produce a named hold. A documentation update that fails after confirmed delivery stays pending independently. |
| CP-6 | Compose an independently replaceable Git repository, work tracker, review provider and checks provider without changing callers. Fixture providers cannot reach live upstream services. |
| CP-8 | A Git update succeeds only for the exact repository, target ref and expected head. When a live source guard is required, the same transaction checks the source. A mismatch changes no ref. |
| CP-9 | A bare Git configuration uses durable ArcNexus work and review records. A GitHub configuration uses stable forge references and existing repository-scoped App grants without a personal token or repository Administration access. |
| CP-10 | Configured external checks are tied to the applicable recorded revision and review evidence. An unavailable required check cannot produce a successful delivery. |
| CP-11 | After a verified Git publication, documentation reconciliation posts the landed commit once and closes the original GitHub PR only while it still represents the delivered change. It preserves a newer or retargeted PR and records actual provider state. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

CP-1, CP-2, CP-3, CP-5, CP-7
