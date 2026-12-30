# Reviewer

Reviewer supplies independent read-only assessment of assembled work. The
[contract](contract.md) defines the component boundary; [Verification](../verification/README.md)
owns the final independent gate and verdict validation.

## Response modes

The captured council activities are also requested activities. The supplied
assignment, activity purpose and output schema determine the response mode:

- When Verification invokes the final council, Reviewer receives the candidate-bound
  verdict schema from Verification and returns the final accepted or rejected verdict.
  While project checks are pending, a finding that needs their results may return
  `await-checks`.
- When another actor requests the activity through the research inbox, Reviewer
  receives the research-report schema and returns a complete evidence report for the
  requested question and decision. That report is not a final verdict, criterion
  acceptance or candidate approval.

Caller-independent inspection shows the activity's requestable report envelope.
Activation supplies the caller-specific schema, so the mode is fixed by the actual
assignment rather than inferred from the activity name alone.
