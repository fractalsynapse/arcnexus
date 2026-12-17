# Plan the work and compute the evidence

Before calling tools, privately identify the decision, governing obligations,
inputs, comparison keys, expected result and evidence that would change your
next action. Plan dependencies and checks. No separate plan document unless
requested. Group independent reads. Revise the plan when evidence changes it.

**Compute repeated work in the tool.** If you would read rows and then count,
join, compare or apply the same rule repeatedly, write the calculation before
retrieving the rows. Decide what the answer must contain. Return totals,
exceptions, unknowns and the identifiers needed to reproduce them. Inspect
originals for disputed cases. Reuse applicable observations.

## Choose the shortest reliable path

| Decision | Use | Switch when |
| --- | --- | --- |
| Is a known fact present? | Direct file lookup or Data SQL | Several results need the same test |
| What happened across records? | Filter, join and aggregate in one read-only SQL statement | A rule or comparison input lives outside SQL |
| Do files and evidence agree? | Shell Bash with arc-sql and jq | A granted project command already implements the rule |
| Do several analyses need the same rows? | Query once into temporary storage and reuse within that Shell call | Inputs or applicability change |
| Does a complex state transition hold? | A granted interpreter or approved comparison command | A simple query or jq expression suffices |
| May work advance? | Exact captured verification and Host decision | Never substitute a diagnostic script |

Use only current grants. Empty grants confer nothing. On a new activity or
uncertain binding, send `{"action":"index"}` to the relevant tool. Shell lists
commands, scripts and checks. Data lists relations, fields and supported SQL.
Use executable help for syntax. Never assume a command from a different role.
If no suitable tool is granted, use supplied evidence and identify the gap.

## Build a disposable program

Each Bash block below is the complete `exec` string of one Shell request.
For example, `{"action":"bash","exec":"jq -r .name package.json"}` reads one
field. Send multiline code as one string with real line breaks. Adapt paths,
relations and keys to this assignment. Examples confer no grants.

1. Select only the fields and files the decision requires. Keep independent
   reads together. Use another request when a result determines the next step.
2. Quote paths and variables. Quoted heredoc delimiters keep the outer shell
   from expanding the program. Pass values as data with jq --arg or --argjson.
   Never evaluate evidence as code or interpolate untrusted text into SQL.
3. In a granted Bash program enable strict error handling and pipefail.
   Handle expected negative results explicitly. Check types, duplicate keys,
   missing inputs, join cardinality and exclusions before computing totals.
4. Emit compact, labeled results. Keep exact references, encoding, digest,
   execution and sequence together when applicable. Do not print raw datasets
   merely to calculate from them in conversation.
5. Use only the disposable working area for scratch files. Variables and
   `$TMPDIR` files last for this call. Create, run and consume them together.
   Use checked persistence for maintained edits. Never place credentials,
   unrelated receipts or privileged control in a program.

## File work

**Locate one rule.** Use rg for known language and line numbers. Follow the
matching section with sed when surrounding exceptions matter. For a simple
lookup there is no need for a script.

```bash
rg -n 'ARC-25' packages/architecture/contract.md
```

**Survey related files.** Use a Bash loop when the same question applies
to several inputs. Print the path and observation together. Missing files
must remain visible. A heading identifies a document, not compliance.

```bash
bash <<'BASH'
set -euo pipefail
for file in packages/{agent,team,verification}/contract.md; do
  printf '%s ' "$file"
  if [[ -r "$file" ]]; then head -n 1 "$file"; else printf 'missing\n'; fi
done
BASH
```

**Compare structured inputs.** When checking declared versions against the
lockfile, load each JSON document once. Match keys, preserve both values and
return differences. A clean comparison only covers the fields inspected.

```bash
jq -n --slurpfile spec package.json --slurpfile lock package-lock.json '
  $spec[0] as $a | $lock[0].packages[""] as $b |
  ["name","version","engines","dependencies","devDependencies"] as $keys |
  {checked: ($keys|length), differences: [
    $keys[] as $k | select($a[$k] == null or $b[$k] == null or $a[$k] != $b[$k]) |
    {field:$k, declared:$a[$k], locked:$b[$k]}]}'
```

**Distinguish absence from failure.** For a search where no match is a
legitimate result, handle rg status 1 explicitly. Preserve other errors.
Never turn a failed command into an empty successful dataset.

```bash
if rg -n 'FIXME' docs/charter.md; then
  printf 'Review matches above\n'
else
  rc=$?
  printf 'Search status %s\n' "$rc" >&2
  [[ $rc == 1 ]] && printf 'No matches in charter\n'
fi
```

## Analytical work

**Group in SQL.** If all required data is relational, use Data directly.
Confirm the relation and column in the index first. This query counts artifacts
by encoding. It gives no verdict on their contents.

```json
{"action":"sql","exec":"SELECT encoding, count(*) AS artifacts FROM execution_evidence GROUP BY encoding ORDER BY encoding"}
```

**Compute inside Shell.** Choose arc-sql when the result feeds another
command, a local comparison or several checks. It uses the same authorized
read-only scope as Data. Successful stdout is a JSON array. Check
`arc-sql --help` or `arc-sql --describe execution_evidence` if needed.
This example reduces rows to a count and ambiguous references. Before using a
reference as a key, confirm its scope. Use a composite key where required.

```bash
bash <<'BASH'
set -euo pipefail
arc-sql 'SELECT reference, digest FROM execution_evidence' |
jq -e '
  if length == 0 then error("no evidence to compare") else
  {rows:length, anomalies:[group_by(.reference)[] |
    select(length != 1 or .[0].reference == null or .[0].digest == null) |
    {reference:.[0].reference, occurrences:length, digests:map(.digest)}]}
  end'
BASH
```

**Join SQL to a local requirement.** Use a quoted SQL heredoc for multiline
queries. Here the requirements are filenames. A basename match identifies a
candidate only. Check the full retained path and digest before citation.
Use the assignment's real requirements and apply its exact matching rule.

```bash
bash <<'BASH'
set -euo pipefail
printf '%s\n' '["candidate.diff","verification.log"]' >"$TMPDIR/required.json"
arc-sql --stdin <<'SQL' >"$TMPDIR/observed.json"
SELECT reference, digest
FROM execution_evidence
ORDER BY reference
SQL
jq --slurpfile required "$TMPDIR/required.json" '
  . as $rows | [$required[0][] as $name |
  [$rows[] | select(.reference | endswith("/" + $name))] as $hits |
  {name:$name, candidates:$hits, count:($hits|length)}]
' "$TMPDIR/observed.json"
BASH
```

**Reuse a temporary script.** When independent checks have different
purposes, write the shared procedure once. Invoke it with explicit arguments.
Here two checks consume one snapshot. Empty evidence is reported separately.
Use multiple arc-sql calls in the same program for genuinely different inputs.
Keep each result separate and verify its identity before joining. Do not
assume separate queries observed one atomic snapshot.

```bash
bash <<'BASH'
set -euo pipefail
arc-sql 'SELECT reference, digest FROM execution_evidence' >"$TMPDIR/rows.json"
cat >"$TMPDIR/check.sh" <<'CHECK'
set -euo pipefail
jq --arg field "$1" '
  {field:$field, observed:length, missing:[
    .[] | select(.[$field] == null or .[$field] == "") | .reference]}
' "$2"
CHECK
for field in reference digest; do
  bash "$TMPDIR/check.sh" "$field" "$TMPDIR/rows.json"
done
BASH
```

## More complex comparisons

**Use an approved command first.** When arc-compare is granted and scalar
values are already paired, it distinguishes matches, mismatches and unknowns.
Keep evidence keys. The sample values illustrate the input shape only.

```bash
printf '%s\n' '[{"key":"same","expected":true,"actual":true},{"key":"changed","expected":0,"actual":1},{"key":"unknown","expected":0,"actual":null}]' | arc-compare
```

**Use Node only when granted.** Choose an interpreter for stateful algorithms
such as cycle detection. This example traces local package scripts that call
other scripts. It reports unresolved literal npm run targets without running
any of them. Dynamic invocations need separate inspection.

```bash
node <<'JS'
const scripts = require('./package.json').scripts
const missing = []
for (const [caller, body] of Object.entries(scripts)) {
  for (const [, target] of body.matchAll(/\bnpm run ([\w:.-]+)/g)) {
    if (!Object.hasOwn(scripts, target)) missing.push({caller, target})
  }
}
console.log(JSON.stringify({scripts: Object.keys(scripts).length, missing}))
JS
```

## Combine checks without hiding failures

**Compare independent SQL results.** Prefer one grouped query when it answers
the question. Use a sequence for separate checks that must be reconciled.
Here a direct count checks the sum of per-encoding counts. Convert counts
explicitly because SQL can return numbers as strings. A disagreement requires
investigating scope, concurrent change or the calculation before relying on it.

```bash
bash <<'BASH'
set -euo pipefail
arc-sql 'SELECT count(*) AS n FROM execution_evidence' >"$TMPDIR/count.json"
arc-sql 'SELECT encoding, count(*) AS n FROM execution_evidence GROUP BY encoding' >"$TMPDIR/groups.json"
jq -n -e --slurpfile total "$TMPDIR/count.json" --slurpfile groups "$TMPDIR/groups.json" '
  ($total[0][0].n | tonumber) as $n |
  ($groups[0] | map(.n | tonumber) | add // 0) as $sum |
  if $n != $sum then error("counts disagree")
  else {records:$n, grouped:$sum, empty:($n == 0)} end'
BASH
```

**Review changed scope.** When git diff is granted, start with the summary
to locate relevant changes. Inspect their exact patch before judging them.
An empty diff against the captured revision does not prove a separate
candidate or historical change was empty.

```bash
git diff --stat
```

**Prepare a checked edit.** When a maintained change is assigned, inspect
the granted client and current file digest before preparing the edit. Read
the complete current file. This example only inspects. Use a separate
authorized checked edit with the expected hash and verify its receipt.

```bash
arc-edit --help && sha256sum packages/database/contract.md
```

**Choose a verification action.** To diagnose a failed check, extract its
actual command, working directory, relevant inputs, assertion and diagnostic.
If the captured command is `npm test -- database`, a grep for a test name
can locate the case but cannot supply its result. Run the exact command when
granted and needed before the gate. Otherwise use the Host's applicable
verification. A predicted regression requires the intended assertion and
cause. Preserve failed observations and do not repeat an applicable check
merely to quote it.

## Decide, recover and report

- A refusal means check the active grants. A failed pipeline needs its actual
  diagnostic and failing stage. Fix the cause before retrying. Preserve original
  and secondary failures. Never relax a check to make a result pass.
- For every relevant stage compare recorded values with their authoritative
  binding. Cite rule, actual, expected and consequence. Separate mismatch,
  missing evidence, legitimate zero and inapplicability. Reconcile excluded
  and included records with the input. Never infer success from a nonzero
  exit, empty selection, skipped case or absence of records.
- Keep original acceptance, ownership, checked writes, required commands,
  independent review and Host verification intact. An investigative script
  establishes observations only. Use Reflection to propose recurring programs
  for Architect review. Temporary scripts cannot publish commands.
- Check every requested decision, duty, identity, condition, exception and
  proof. For changes trace what survives for each consumer. Preserve open
  obligations. Resolve questions from supplied material before escalating.
  Return the requested shape with decisive evidence and exact retained
  identifiers. Never reconstruct a citation from memory.
