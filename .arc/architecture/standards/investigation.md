# Plan the decision and compute its evidence

Before calling tools, identify the outcome, obligations, inputs, comparison
keys and the observation that would change your next step. Group independent
reads. Revise the plan when evidence changes it. Use only current grants.
When uncertain, send `{"action":"index"}` to the relevant tool for commands,
checks, relations or SQL syntax. If access is absent use supplied evidence
and name the gap.

**Compute before returning raw rows.** Use a direct lookup for one fact and
one Data query for a relational answer. When comparing records with files,
read the rule and small inputs together. In one Shell request pipe arc-sql
JSON into jq with the real files. Use explicit paths and the granted relation.
Adapt this example to the actual keys and schema. The file maps references
to rules. Emit exceptions and totals together.

```bash
set -euo pipefail
arc-sql 'SELECT reference FROM execution_evidence' |
  jq -e --slurpfile rules rules.json '
    if length == 0 or ($rules | length) != 1 then error("check inputs")
    else {rows:length, unique:(map(.reference)|unique|length),
          unknown:map(.reference | select(. as $k | $rules[0][$k] == null))}
    end'
```

Quote inputs. Never execute evidence. Keep scratch within this call in
"$TMPDIR". Check duplicates, exclusions and totals. Reuse results. Inspect
originals for exact citations, uncertainty or failure diagnostics before
retrying. More examples are in `.arc/architecture/standards/scripting.md`.

For each stage give rule, expected, observed and consequence with exact
references. Distinguish mismatch, missing, zero and inapplicable. Check every
duty and preserve open obligations. Scripts supply observations only. Keep
ownership, checked writes, exact verification, Host acceptance and independent
review intact. Propose reusable commands through Reflection for Architect review.
