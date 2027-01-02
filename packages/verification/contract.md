# Verification plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Run formal contribution checks only after the selected sequence's self-review.
Preserve the original checkpoint and criterion before implementation. Replay
the new, owned test inputs on that checkpoint in isolation, then require the
candidate to pass. A requested development probe is optional and cannot
waive a mandatory requirement. Standalone checks retain their captured scope.
An unexpected failure returns to the accountable activity through Workflow.
Resolve expected-red and deliberate negative tests against their recorded expected
results.

Start the captured acceptance checklist alongside the independent council on
the same assembled tree. A member requiring results waits for the checklist.
Other members may assess independent evidence while checks run, requesting
completed evidence before deciding a check-dependent finding. Retain every
conclusion and collect deterministic results before returning to Direction.
Unanimous acceptance of the same candidate and successful applicable checks
are both necessary. Bind each opinion to its actual evidence and the combined
verdict to all final inputs. Retain all rejected criteria with accountable
owners. A failed required command retains the exact observation and blocks
delivery. Route attributable failures locally and cross-owner failures through
Direction. Missing, skipped or unavailable evidence creates a named hold.
Preserve the run identity and applicable evidence through correction.

Bind the verdict to the candidate, captured acceptance, checks and environment.
Reuse evidence only when those inputs match. The reviewer receives the complete
evidence by reference with complete reads through authorized Data relations. Measure evidence size and report harness
refusals without suppressing or sampling evidence. A verdict records reviewer
identity, profile, criteria, evidence and input digest. The reviewer never writes
candidate files or uses the delivery capability.

Bind each check or observation to its actual relevant inputs and environment;
bind the independent verdict to the full candidate and the approved model used
for verification. The Host compares the exact resolved command, working
directory, relevant source, dependencies, approved scripts, authority, parser,
runtime, service state and expected outcome. A steward execution qualifies
only when trusted evidence establishes equivalence. A failed assertion must
match recorded intent for expected-red evidence. An exit code alone cannot
establish it. Reject unrelated failures.
An approved in-run model transition revalidates affected observations before the
next activity; it never rewrites a historical result or weakens original acceptance. A scoped observation may be
reused after unrelated edits only when its declared inputs and environment match.
Before delivery a changed candidate requires an applicable independent verdict. Return
malformed or invalid review citations to the Reviewer for repair with the exact
finding while retaining the candidate and unchanged check evidence.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| VI-1 | The Host joins a complete passing checklist and unanimous independent council verdicts for the exact candidate. Reuse evidence only while its inputs and environment match. |
| VI-2 | A verdict that cites no acceptance id, or cites one the plan does not contain, is rejected as invalid. |
| VI-3 | A required check reported `skipped` or `unavailable` leaves the candidate unaccepted and the run blocked with the reason. |
| VI-3a | A failed required candidate check retains its evidence and prevents publication regardless of concurrent approvals. A results-dependent assessment awaits applicable evidence. |
| VI-4 | A bundle is assembled in full at any size, with artefacts carried by reference and read on demand; the recorded measures name its bytes, item count and largest contributors, and no paging loop is entered. |
| VI-4b | When an external harness cannot accept an input, the check is recorded `unavailable` with the measured byte count and cause; the content is never trimmed to make it fit and the candidate is not accepted. |
| VI-5 | A changed candidate digest makes the previous verdict inapplicable. Identical inputs and environment recover the same recorded verdict. |
| VI-6 | Reuse a steward observation for the exact required command only with equivalent captured inputs, environment and expected outcome. A diagnostic subset, changed command or changed input digest requires fresh verification. |
| VI-7 | Verification cannot edit the candidate: an attempted write is refused by the checked-edit path, and no verification stage grants itself write authority. |
| VI-8 | The reviewer runs under the reviewer profile with read-only scope, and is never the steward who authored the change. |
| VI-9 | After self-review the Host replays the predicted public assertion against the unchanged pre-implementation code with only validated owner tests overlaid. Require matching criterion, status and failure evidence and a passing candidate. An unrelated failure, missing prerequisite or unexpected pass cannot count. Preserve deliberate negative tests and confirmed expected failures as successful evidence. |
| VI-10 | A valid rejected verdict names each failing acceptance id and its accountable owner. Direction revises pending corrective work while preserving original acceptance. A malformed verdict returns to the same Reviewer for repair before any plan revision. |
| VI-12 | A verification regression consumes the actual assembled record shape and fails when that shape is wrong, even if an alternate fixture would have passed. |
| VI-13 | The reviewer reads within its captured read scope. Widening that scope is an authority decision for the architect, never a size decision taken by verification. |
| VI-14 | Delivery consumes the accepted verdict and does not run a separate engineering verification pass. |
| VI-15 | A verdict is recorded as evidence with its reviewer identity, profile and input digest, so a later run can show what was actually seen. |
| VI-16 | Verification never merges, publishes or answers a human gate on anyone's behalf. |
| VI-17 | An ordinary failed component check returns to its accountable activity without Direction. Final independent rejection invokes Direction. Reviewer response repair retains the exact candidate and applicable check evidence. |
| VI-18 | Reuse depends on a check's declared relevant inputs and environment. An unrelated edit does not alone invalidate a scoped observation; a changed relevant input reruns it, and a changed candidate invalidates its prior verdict. |
| VI-19 | An approved model transition preserves unaffected observations and original acceptance, refreshes checks whose relevant authority or parameters changed, and obtains an applicable independent verdict for the final candidate and model. |

## Deferred

The preceding accepted revision records these scenarios. They are outside first-build qualification.

VI-11
