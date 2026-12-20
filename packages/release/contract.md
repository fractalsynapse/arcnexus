# Production release boundary

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Staging integration completes engineering. The maintainer alone authorizes and
performs the protected-branch merge and tag and controls production publication
and deployment. Published identities are immutable.

Release may observe a maintainer-authorized production change through trusted
provider bindings. Record the exact production merge commit and the applicable
catalog policy. When a release has a tag or published artifacts or deployments,
record their exact identities and relationships to that commit. Run the declared
production source checks against the exact main commit and obtain live checks
for the applicable deliverables. Report Delivered only after the required
publication facts and live results pass. Missing evidence retains a named hold.

A confirmed failed production check tracks one incident for the retained release
identity. Link its original goal, exact failed check and observations and the
affected commit or artifact. Admit that incident to Direction at
production-outage priority through the normal task service. Repeated checks and
restarts attach to the existing incident. Hold ordinary promotion to the
affected production target while the incident is unresolved. A corrective
release follows the normal maintainer approval and protected effects boundary.
Close the incident and record verified recovery only after observing the
corrective production release and passing checks. Automated merge to main,
tagging, publication and deployment remain outside the runtime's authority.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| RE-20 | Staging evidence cannot satisfy a production release claim, and the runtime refuses a protected-branch merge, tag, publication or deployment. |
| RE-21 | A failed observed production check leaves the release short of Delivered and creates one Director-led incident per retained release. Retries preserve the evidence and original publication. A correction does not resolve the incident until a separately authorized release passes the applicable production checks. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

RE-1, RE-2, RE-3, RE-4, RE-5, RE-6, RE-7, RE-8, RE-9, RE-10, RE-11, RE-12, RE-13, RE-14, RE-15, RE-16, RE-17, RE-18, RE-19
