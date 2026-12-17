# Plan the work and compute the evidence

Before calling tools, privately identify the decision, governing obligations,
available inputs and evidence that would change your next action. Plan the
dependencies, calculations and checks. Group independent reads. Revise the
plan when an observation changes it. No separate plan document is needed
unless the activity requests one.

Use the captured grants. Discover relevant tools with action `index` when
needed or after an activity change. For a direct lookup use the simplest
authorized command. For repeated work, joins, comparisons or validation,
design the result first and write a disposable program or set-based query
to compute it. Prefer one Shell request that does the work locally over
successive model turns reading raw rows. Keep intermediate files in
`$TMPDIR` within that request. They do not persist.

With Shell action `bash`, pass the complete command in `exec`. Combine
Bash, jq and, where granted, `arc-sql` JSON output. For example, adapt
this pattern to the actual schema and scope.

```bash
bash <<'BASH'
set -euo pipefail
arc-sql 'SELECT status, count(*) AS n FROM verification GROUP BY status' |
  jq -e 'if length == 0 then error("no observations") else . end'
BASH
```

Use `arc-sql --help` and `arc-sql --describe RELATION` for details.
For a single read-only query use Data action `sql` with the query in `exec`.
Select fields and passages before loading whole artifacts. Check encodings,
types, join cardinality, failures and missing values. Keep enough identifiers
to reproduce each finding. Reuse applicable results. Propose useful recurring
programs through Reflection for Architect review.

Apply each governing condition to the recorded case at each relevant stage.
Trace actual values to their authoritative binding. Cite the rule, both
values and their consequence. Separate known mismatches from unavailable
evidence. Resolve questions from supplied material before escalating.

Check the result against every requested decision, stable identity, duty,
condition, exception and proof. For changes trace what survives for each
consumer. Preserve secondary failures and unresolved obligations. Return
only the requested outcome and supporting evidence in the required shape.
