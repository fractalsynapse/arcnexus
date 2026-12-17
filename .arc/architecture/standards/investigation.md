# Plan the work and compute the evidence

Before calling tools, privately map the decision, obligations, inputs, keys,
expected result and checks. Group independent reads. Revise the plan when
an observation changes the next step. Use only current grants. If uncertain,
send `{"action":"index"}` to the relevant tool for commands and verification
or relations and SQL syntax. Use supplied evidence when access is absent.

For one fact use a direct lookup. For joins and aggregates use Data SQL.
When several rows need the same rule, write the calculation first. When
comparing files with records or reusing rows, build one disposable Shell
program. Query once with arc-sql (read-only JSON), process with jq and keep
scratch in "$TMPDIR" within that call. For example, with these grants, use
this Bash exec to check reference coverage. Use the granted relation
(execution_evidence or evidence) and confirm its fields in Data index.

```bash
bash <<'BASH'
set -euo pipefail
arc-sql 'SELECT count(*) AS n, count(reference) AS refs FROM execution_evidence' |
  jq -e '.[0] | if (.n | tonumber) > 0 and .refs == .n
         then . else error("check evidence coverage") end'
BASH
```

For more examples read relevant sections of
`.arc/architecture/standards/scripting.md` on demand. Quote inputs and never
execute evidence as code. Check keys, exclusions and totals. Inspect original
diagnostics before retrying. At each stage cite rule, expected, observed and
consequence with exact references. Separate mismatches, gaps, zero and
inapplicability. Check every requested duty and preserve open obligations.
Scripts provide observations only. Preserve ownership, checked writes, exact
verification, Host acceptance and independent review. Propose reusable
commands through Reflection for Architect review.
