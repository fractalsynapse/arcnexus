# Reviewer plugin contract

Stage: **locked**. The [registry](../../docs/interface/registry.yaml) records its status.

Reviewer supplies each independent read-only Agent selected by the project's
council. Each member has a distinct activity and conversation, gives Architect
evidence-linked feedback, and cannot change the candidate. [Verification](../verification/contract.md) owns the
acceptance gate and supplies the candidate, original goal, captured criteria,
trusted check results and authorized task evidence by reference.

`assess(input, signal)` uses [Agent](../agent/contract.md) for the independent
verdict on the candidate and criteria. The Reviewer can choose to request
read-only research using its mapped component through the shared inbox. The
assessment resumes with the recorded report and binds the verdict to the
evidence it used. A research request preserves the candidate, criteria and
acceptance checklist. The Reviewer can open a human clarification gate and
resume against the same candidate, criteria and checklist with the verbatim
answer. A rejection
names the deficient criteria, evidence and accountable owners so
[Direction](../direction/contract.md) can sequence corrections.

The same activation can return evidence-linked lessons for `.arc/learning/`,
which Reviewer owns. A lesson describes what happened, what may generalize and
which observation supports it. The host records lessons with the task evidence
through Coordination. Any tracked learning note enters through a checked change
with its own acceptance. Recording a lesson never changes the candidate tied to
the verdict. Lessons remain proposals until the architect adopts them.

A run that ends before a Reviewer activates retains its observations without a
Reviewer verdict or proposal. For a Reviewer that activated, its declared
Reflection follows the recorded assessment conclusion, including rejection or
interruption. It uses the original captured read scope and can report
evidence-linked improvements to Reviewer instructions or shared standards. The
Host records these in the project proposal list. Reflection does not change the
assessment, candidate or delivery eligibility. A Reviewer can cite earlier
observations when they belong to its captured evidence scope.

### Commit wording from review

Reviewers may return a proposed commit subject and body tied to the exact
changes and evidence they assessed. The final independent Reviewer can provide
the wording for the staging landing message alongside its verdict. Retain
wording separately from the verdict and validate it against observed changes.
A wording proposal grants no write, approval or publication capability and
does not change the candidate or the verdict. An unavailable or inapplicable
suggestion leaves the Host to render the same template from verified facts.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| RVR-1 | Verification obtains an independent read-only verdict from every selected council activity. Research and clarification return to the same assessment. Rejections route criterion-linked findings to Direction after all results arrive. |
| RVR-2 | A lesson cites actual execution evidence and carries no authority to weaken acceptance or change active instructions. |
| RVR-3 | Recording a lesson through Coordination leaves the accepted candidate digest and its delivery eligibility unchanged. |
| RVR-4 | An interruption before Reviewer activation preserves observed evidence without inventing a verdict or proposal. An interruption after activation preserves the conclusion and allows the declared Reflection to resume with the original evidence scope. |
| RVR-5 | The independent Reviewer can propose specific commit wording for an exact candidate. Missing or unsupported wording leaves the evidence and verdict unchanged and the Host renders a fact-based message. |
