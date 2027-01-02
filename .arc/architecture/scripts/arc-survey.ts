/** Emit a query for the activity's existing read-only arc-sql client. */
const modes = {
  '--summary': `WITH usage_by_activation AS (
    SELECT run, activation, count(*) AS turns,
      sum(uncached_input_tokens) AS uncached, sum(output_tokens) AS output,
      count(uncached_input_tokens) AS known_inputs, count(output_tokens) AS known_outputs
    FROM turn_usage GROUP BY run, activation
  )
  SELECT a.component, count(*) AS starts, count(a.finished_sequence) AS finishes,
    count(a.failure) AS failures, sum(a.elapsed_ms) AS reported_ms,
    count(a.elapsed_ms) AS timed, sum(u.turns) AS reported_turns,
    count(u.turns) AS metered, sum(u.uncached) AS reported_uncached,
    sum(u.known_inputs) AS known_inputs, sum(u.output) AS reported_output,
    sum(u.known_outputs) AS known_outputs, max(a.sequence) AS latest_start
  FROM activities a LEFT JOIN usage_by_activation u ON a.run=u.run AND a.activation=u.activation
  GROUP BY a.component ORDER BY a.component`,
  '--verification': `SELECT command, status, reused, count(*) AS observations,
    count(duration_ms) AS timed, sum(duration_ms) AS reported_ms, max(sequence) AS latest_check
    FROM verification GROUP BY command, status, reused ORDER BY command, status, reused`,
  '--collaboration': `SELECT run, kind, count(*) AS requests, max(sequence) AS latest_request
    FROM handoffs GROUP BY run, kind ORDER BY run, kind`,
  '--architecture': ['assessments', 'proposals', 'decisions', 'architecture_revisions', 'landings']
    .map(
      (name) =>
        `SELECT '${name}' AS stage, count(*) AS records, max(sequence) AS latest FROM ${name}`,
    )
    .join(' UNION ALL '),
};

function survey(args: string[]) {
  const [mode, component, detail] = args;
  if (args.length === 1 && mode && Object.hasOwn(modes, mode))
    return modes[mode as keyof typeof modes];
  if (
    args.length === 3 &&
    mode === '--component' &&
    component &&
    /^[a-z0-9-]+$/.test(component) &&
    detail === '--history'
  ) {
    return `SELECT e.execution, a.run, a.sequence, a.activity, a.profile, a.finished_sequence,
 a.failure, a.elapsed_ms, a.activation FROM activities a JOIN executions e ON e.run=a.run
 WHERE a.component='${component}' ORDER BY a.sequence`;
  }
  throw Error('Use arc-survey --help for a supported selection');
}
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(`Pipe the query to arc-sql for JSON. Use arc-survey --summary | arc-sql for recorded activity and usage.
Select --verification for observations by status and reuse, --collaboration for requests, or --architecture for proposal through landing counts.
Use arc-survey --component coordination --history | arc-sql to trace starts. Join turn_usage and conversations on run and activation for rates and usage. Unpriced work has unknown cost.
Compare with current bindings. Missing records are unknown. Counts describe observations, not causes, duplicated work or confirmed handoffs. Check exact inputs and original execution and sequence before citing.`);
} else console.log(survey(args));
