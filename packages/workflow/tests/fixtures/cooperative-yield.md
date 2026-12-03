# Cooperative yield declaration coverage

This is declaration-only Testing for 809-workflow-yield-boundary. Canonical
types live in services.ts and are exported through Workflow's public index.
No production caller invokes acknowledgeYield yet. No behavioral correction,
Coordination persistence, worker release or orchestration is claimed here.

The public unit fixture cooperative-yield.test.ts supplies a completed Plan
child, absent inventory and the first unfinished Architect position. A second
fixture supplies a completed captured goal, pinned ordered inventory and the
next goal position. The session port returns an explicit acknowledgment with
the same invocation, admission, child, cursor and inventory. Exact payload
assertions characterize the fixture; repeated receipt identity characterizes
the required replay shape, not an implemented persistence service.

Compile-negative assignments reject interrupted child outcomes, active-child
completion markers, terminal continuation positions and treating a yielded
result as terminal TaskOutcome. These are declaration evidence, not an
intended behavioral red. They catch widening the public types to include those
invalid alternatives. Runtime eligibility still requires Workflow to observe
successful child completion and reconcile effects; static types alone cannot
establish those facts or prove that an acknowledgment matches its request.

Coordination's consumer must persist the supplied boundary before returning
RefinementYieldAcknowledgment. admission identifies the existing foreground
admission; receipt identifies the durable yield acknowledgment. invocation and
child.identity remain the original logical identities. completed names the
successful position; continuation names the first unfinished position, never
invocation completion. inventory.identity refers to the existing retained
inventory and goals preserves its exact ordered entries. uncaptured means no
inventory has been captured, not a captured inventory containing no goals.

An absent optional operation or undefined response means no acknowledgment and
does not authorize release. A thrown failure also grants no release. Replay
must recover the original receipt and exact boundary. Before acknowledgment,
recover successful child outcomes and reconcile external effects; afterward,
recover committed continuation without replaying assessment or publication.

Implementation must obtain separate exact approval and committed Host application
of the affected protected declaration before enabling this seam. It must retain
the existing exclusive behavior until that authority and the persistence handler
are available. The optional signature is source-compatible declaration support,
not evidence of an installed handler or new permission.

Full 809-workflow assembly must reuse these exports, return RefinementResult,
and keep yielded results out of finish, terminal cleanup and invocation completion.
It must reject active, interrupted, failed and approval-pending children, reconcile
empty Run/report completion, verify acknowledgment identity before returning
control, and demonstrate actual child-before-parent and acknowledgment-before-Host
recovery through existing services. Real transactional release and restart tests
belong with those implementations. Staging movement requires affected evidence
revalidation while retaining applicable approvals and completed observations.

Candidate verification and independent acceptance precede staging integration.
The explicit managed-provider demonstration follows landing; #810 remains the
later live consumer. This fixture adds no scheduler, persistence store, priority
policy, authority or quantitative limit.
