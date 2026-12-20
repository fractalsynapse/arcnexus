# Architect performance baseline

Part of [recovery phase 5](recovery.md) and #842. Metric definitions v1.
Compare how much useful work Architect discovers, gets adopted and later verifies
for the time and compute spent. Preserve unsuccessful runs in the denominator.
This is a measurement reference for the evaluator. Keep it outside blind inputs.

## Retained-history baseline · 2026-12-13

Both isolated runs used unguided Architecture Update with GPT-6.2 Sol at medium
reasoning for Updating. B followed A on the same project. The guide, runtime
and project history changed. These observations establish a baseline for
comparison but cannot isolate the effect of any one change.

| Measure | A | B |
|---|---:|---:|
| Finished receipts available at intake | 66 | 67 |
| Finding groups at intake | 9 | 5 |
| Submission to first proposal gate (ms) | 193806 | 229868 |
| Updating model time (ms, rounded) | 179633 | 216521 |
| Files read directly, distinct | 36 | 77 |
| Component specifications read directly, distinct | 2 | 29 |
| Components in catalog | 29 | 29 |
| Components assessed | 13 | 19 |
| Assessed components citing architecture files | 0 | 18 |
| Finding decisions | 5 | 7 |
| Independently discovered discrepancies, evaluator confirmed | 0 | 2 |
| Decisions addressing findings | 2 | 2 |
| Guide files proposed | 2 | 5 |
| Guide files verified on isolated staging | 2 | 5 |
| Comparable behavioral effects established | 0 | 0 |
| Updating input tokens | 1080231 | 1248250 |
| Updating cached input tokens | 1000064 | 1169024 |
| Updating uncached input tokens | 80167 | 79226 |
| Updating output tokens | 6882 | 8668 |
| Approval wait (ms) | 1126432 | 445651 |
| Approval submission to verified landing (ms) | 94885 | 83419 |
| Submission to verified landing excluding approval wait (ms) | 288691 | 313287 |
| Submission to terminal result including all waits (ms) | 2175486 | 863441 |
| Whole receipt reported input tokens | 2403504 | 2171412 |
| Whole receipt reported cached input tokens | 1966720 | 1903232 |
| Whole receipt reported output tokens | 17335 | 13393 |
| Reflection contributions completed / eligible | 1 / 2 | 2 / 2 |
| Accepted steward proposals from those Reflections | 0 | 0 |
| Operator repair required | Yes | No |
| Attributable cost | Unknown | Unknown |

A required a worker interruption and runtime replacement after publication.
Its Reviewer Reflection failed. Its token totals cover reported usage only.
B found more independent issues at higher assessment time and output, with
941 fewer uncached input tokens. Both landed. Neither landing establishes a
behavioral improvement without a subsequent comparable observation.

## Evidence anchors

Project `0c02cc12-4859-4128-9c76-cf9bf7027c50`. All times UTC.
The database journal and Git remain authoritative. Keep individual runs and
artifacts there. This table fixes the reference sample for future regression tests.

| Identity | A | B |
|---|---|---|
| Receipt | `5344f1d9-3095-4d3a-b217-53b1344d3002` | `ec5daee3-6839-4e5a-843f-97ff3dff36f9` |
| Architect execution | `26c683d4a373f61c89be11858e36bd183650525734b971ec6bd0221c680698a5` | `c51f4d03c54e06a8541f24c13e81d14e3f3bb8e5a5578f7cc34a538ca79ae75e` |
| Intake | `d9915ff34b7233093d3f2f67ba74b0402f0ebf09` | `34d8dc78d840ff22d48071598dd2f61b769b621b` |
| Host source | `71020c24` then `769013fd` | `19ec42cf` |
| Updating start / finish sequences | 323502 / 327998 | 333249 / 339194 |
| Assessment / first gate sequences | 328001 / 328006 | 339197 / 339202 |
| Submitted / approval sent | 19:42:07.165 / 20:04:07.403 | 20:21:57.480 / 20:33:12.999 |
| Verified staging / terminal sequences | 329421 / 333235 | 340584 / 341089 |
| Verified commit | `891df96898935a3a52ab39c0aa237e172a0bc5a9` | `b8452a8388dde5bd7a777b1266339c55c3b3bc4d` |

## Comparison rules

- **Identity.** Key a run by project and receipt, link each execution, attempt,
  activity and activation, and cite observations by original execution and
  sequence. Preserve intake revision, guide revision, model actually reported,
  reasoning, Host image, feedback mode and available history at submission.
  Compare unguided runs separately from directed work. Score efficiency on
  equivalent inputs and measure adopted effects across explicitly linked revisions.
- **Time.** Measure submission through first review wait, verified publication
  and final receipt separately. Use the original submission and approval-send
  timestamps and the corresponding journal events. Subtract only actual approval
  waits from active delivery. Keep retry, check, provider and operator repair
  time visible. A proposal wait is unfinished. A run without a gate has no
  time-to-gate value. Include time spent on failed runs.
- **Usage.** Match native starts, finishes and reported usage by activation.
  Sum the Architect Updating turns through first assessment, including corrections.
  Separately total all attempts and linked children of the receipt, including
  Reviewer and Reflection. Count each original observation once across retries.
  Use reported input minus cached input for uncached tokens only when both
  counters are available and valid. Never add cached input to total input.
  Preserve missing usage and pricing as unknown. When priced, divide total
  attributable spend, including failures, by verified accepted outcomes.
- **Breadth.** Count distinct paths in successful direct file-read results
  during Updating. Count component definitions among those paths from the
  captured catalog. Keep searches and catalog listings separate. Count distinct
  components in the structured assessment coverage, then the subset with a
  source citation under the captured architecture directory. A read or citation
  alone does not prove the comparison was meaningful.
- **Discovery.** Freeze the pre-run project findings and proposal identities.
  Reconcile decision keys, related keys and equivalent underlying problems
  against that snapshot. Count genuinely new, supported discrepancies once.
  Keep reopened issues, known issues, unsupported findings and missed private
  controls separate. Evaluator judgments need a cited reason and must remain
  outside blind inputs. If no intake snapshot survives, novelty is unknown.
- **Delivery.** Count addressed decisions and distinct guide paths proposed.
  Credit a landed path only after matching approved content, parent, tree,
  independent verdict and staging verification. Record a measured effect only
  with an applicable before/after observation for the same behavior and
  acceptance. Include negative and inconclusive comparisons explicitly.
- **Reflection.** Count eligible contributions, completions, repairs, failures
  and accepted proposals by original contribution. Keep adoption and measured
  effects separate. A successful receipt can still have a failed Reflection.

## Reading the current implementation

Start with project-scoped `read_workflow`, `read_architect_metrics`,
`read_architecture_proposal` and `list_project_findings`. The
[execution projection](../../packages/coordination/src/postgres/execution-data.ts)
measures the selected attempt and computes optimization from retained events.
After recovery, reconcile original activation records before comparing totals.
For example, A's final metrics response reported 116271 input tokens for the
last Reflection alone.

The legacy [optimization field](../../packages/coordination/src/optimization-metrics.ts)
`independentFindings` counts **all assessed decisions**. Its values for A and B
are 5 and 7. Neither that count nor a new key proves independent discovery.
The Web label is “Findings assessed”. The evaluator's separate novelty measure
is 0 and 2 here. Preserve this distinction in future trend views.

## Automatic scorecard (#842)

Every Architect outcome, including a review wait or failure, should expose
the same versioned scorecard through execution metrics and project history.
Replaying a retained journal must reproduce the result without inference.
Show Updating through first assessment separately from all recorded attempts
and children. Keep missing observations unknown. Never credit a review gate
as a landing or award novelty or causality from counts alone.

The writer stores `architectureScorecard` alongside the outcome in the same
transaction. Older and interrupted journals use the same projection on read.
For a specific project execution, use the Architect Web metrics disclosure,
`read_architect_metrics.scorecard`, MCP `read_architect_scorecard`, or the
`project-history` action `scorecard` with input `{ "execution": "…" }`.
The latter reads the saved result without loading the transcript. Use
`assessmentSequence` and the delivery sequence to inspect original observations.

Journal timing begins at the first recorded execution event. A review wait ends
at the recorded decision. The client timestamps in the benchmark above include
different startup and transport intervals. Do not mix the two clocks.
Uncached input covers reported turns with both counters. Check missing usage,
missing counters and incomplete activations before making comparisons.
Compare `cache.firstInference` with `cache.overall` in the scorecard's
accounting, execution profiles and component surveys. The former counts
the first model inference per turn, even on a continued thread. Both report
paired token counts, measured turns, missing turns and a token-weighted
utilization fraction. A missing first-inference report is unknown, even
when the whole turn reports usage. See the [continuity experiment](recovery.md#managed-app-server-experiment-on-gpt-62-sol).

Direct reads count distinct completed file paths. An absent historical read
result increments missing reads. Component files use the catalog directory.
The scorecard reports comparisons as recorded and leaves independent novelty,
operator intervention and causal attribution to evidence review.

### Isolated replay of the retained sample

C is execution `93b2c6a27998a1c02c6edfcb077d31f1437b7bd59d9553ca38f2e18ab6b427b1`
at proposal `57cc26ff`. These are snapshots at the time of replay.

| Journal measure | A | B | C |
|---|---:|---:|---:|
| Time to first review (ms) | 189028 | 225936 | 193547 |
| Updating model time (ms) | 179633 | 216521 | 182568 |
| Updating uncached input | 80167 | 79226 | 60175 |
| Assessed / citing guides | 13 / 0 | 19 / 18 | 29 / 27 |
| Decisions / addressed | 5 / 2 | 7 / 2 | 6 / 1 |
| Proposed / verified guide paths | 2 / 2 | 5 / 5 | 3 / pending |
| Attempts | 4 | 2 | 1 |
| Reflection repairs | 4 | 0 | 0 |
| Active time to verification (ms) | 278803 | 303851 | pending |

No comparable behavioral effect was recorded in these assessments.

### Conversation transitions

The scorecard and project activity survey expose `transitions` derived from
the same confirmed managed turns. Group by conversation name, previous model
and selected model. A null previous model marks the first confirmed turn of
a thread. Equal model names mark continuation. Unequal names mark a switch.
The name alone cannot identify a thread. Consult the original `thread.model`
observation for its ID and ordinal. Older activations without confirmation
remain in profile totals and contribute no inferred transitions.

Compare finished turns, failures, native duration, reported output,
first-inference and overall cache usage against the accepted outcomes for
the same work. Subtract paired overall cached input from paired input for
uncached tokens. Separate failures before confirmation and incomplete
activations from completed turns. Token counts alone cannot establish
billing cost or quality.
