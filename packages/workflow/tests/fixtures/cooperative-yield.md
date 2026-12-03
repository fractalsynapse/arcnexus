# Cooperative yield declaration coverage

Criterion: `809-workflow-yield-boundary-public`.

The consumer fixture recovers the #817 public shape supplied in the complete
operator answer at checkpoint 7143ded0b9e5f3ace71a3a449db4d9a6dd1105ad,
tree 83b4ba9715ac5c634e77b4319efce4da26b0b9f3. The owner export digest is
b43aa5a5a6975cbfb2bb9d4958d7d426197edb3b9bd8e796ced2b27bff559f47.
Original Testing checkpoint e9b5a5d7ed91a06f4c0c585d415ce15002860058
recorded owner-tests exit 0 at journal 360558. Those observations establish
provenance, not a current candidate pass.

Coordination is the independent persistence consumer; later production Workflow
uses the same public exports. The fixture imports those exports rather than
defining competing boundary types. It supplies completed Plan and goal children,
uncaptured and captured ordered inventory, original invocation and admission,
reconciliation evidence and the first unfinished cursor. It checks the optional
acknowledgment port, explicit refusal and the separate yielded result.

The unit regression compiles that TypeScript consumer through the real compiler
and repository settings in a virtual source file next to the fixture. Repository
type/build checks still compile the test harness normally before implementation.
The assertion requires no compiler diagnostics. Missing public exports therefore
fail this public-consumer assertion, rather than aborting test setup. Negative
assignments reject interrupted children, active completion markers, terminal
continuation and passing yield to terminal finish. Widening these declarations
makes the expected-error directives unused and fails the assertion.

This adapts the historical declaration assertions without claiming that a constant
acknowledgment stub proves replay or persistence. Type compatibility does not
prove payload retention, acknowledgment correlation, installed Cordis handlers,
transactional persistence, child recovery or production worker release. Those
belong to Coordination and the later production Workflow and assembled checks.

Implementation must add only the supplied historical services and index hunks,
preserving current escalation question declarations and existing gate behavior.
No protected bytes, reservation behavior or production orchestration changes
are part of this declaration supplier. Current tests must become green after
that reconciliation. The host owns assembled acceptance and delivery.
