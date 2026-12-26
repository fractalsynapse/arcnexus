import {
  imageDigest,
  runtimeImageSchema,
  type RuntimeImage,
} from '../../foundation/src/runtime-image.js';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { Parser } from 'tap-parser';
import { stackReport, type CommandObservation } from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { isDeepStrictEqual } from 'node:util';
import { latestCommand, sameCommandInputs } from './identity.js';

/** Corroborate one predicted Node assertion against the original, complete TAP report. */
export function confirmedRegression(
  event: CommandObservation,
  expected: CommandObservation['expected'],
  history: readonly CommandObservation[],
) {
  if (!expected || event.status !== expected.status || event.diagnostic) return;
  const first = history.find(
    (prior) => prior.status !== null && prior.status > 0 && sameCommandInputs(prior, event),
  );
  if (first && !isDeepStrictEqual(first.expected, expected)) return;
  if (!isDeepStrictEqual(event.expected, expected)) return;
  const failures = assertions(event);
  if (
    failures?.length === 1 &&
    failures[0]?.message === expected.assertion &&
    expected.intent.trim() &&
    expected.assertion.trim()
  )
    return expected;
}

/** Recover only the prediction. Acceptance needs a separate fresh run with every case still present. */
export function reconciledRegression(
  pending: CommandObservation,
  prior: readonly CommandObservation[],
  fresh?: CommandObservation,
  runtime?: RuntimeImage,
) {
  const expected = prior[0]?.expected;
  if (!expected || pending.expected || pending.status !== expected.status) return;
  if (!expected.intent.trim() || !expected.assertion.trim()) return;
  if (
    !prior.some((e) => e.command === pending.command) ||
    !prior.some((e) => e.inputs.source === pending.inputs.source)
  )
    return;
  const cases = predictedCases(prior, pending, expected);
  if (!cases || cases.size === 1 || !matchesCases(pending, cases)) return;
  if (
    fresh &&
    (!newObservation(fresh, pending, runtime) ||
      !isDeepStrictEqual(fresh.expected, expected) ||
      !matchesCases(fresh, cases))
  )
    return;
  return expected;
}

function predictedCases(
  prior: readonly CommandObservation[],
  pending: CommandObservation,
  expected: NonNullable<CommandObservation['expected']>,
) {
  const cases = new Map<string, string>();
  for (const event of prior) {
    if (!sameEnvironment(event, pending) || !isDeepStrictEqual(event.expected, expected)) return;
    const failures = assertions(event);
    const failure = failures?.[0];
    if (
      failures?.length !== 1 ||
      !failure?.id ||
      failure.message !== expected.assertion ||
      cases.has(failure.id)
    )
      return;
    cases.set(failure.id, failure.detail);
  }
  return cases;
}

function sameEnvironment(event: CommandObservation, pending: CommandObservation) {
  const a = event.inputs;
  const b = pending.inputs;
  return (
    event.cwd === pending.cwd &&
    event.status === pending.status &&
    a.authority === b.authority &&
    a.runtime === b.runtime &&
    a.parser === b.parser &&
    a.scripts === b.scripts &&
    (a.dependencies === b.dependencies || (event.stack && a.dependencies === 'none')) &&
    (event.command !== pending.command ||
      (a.services === b.services &&
        isDeepStrictEqual(a.scope, b.scope) &&
        event.stack?.service === pending.stack?.service &&
        isDeepStrictEqual(event.stack?.images, pending.stack?.images)))
  );
}

/** Runtime adoption requires new evidence. The candidate and selected command must remain exact. */
function newObservation(
  event: CommandObservation,
  pending: CommandObservation,
  admitted?: RuntimeImage,
) {
  const { runtime, dependencies } = event.inputs;
  const inputs = { ...pending.inputs, runtime, dependencies };
  if (dependencies !== pending.inputs.dependencies && !(event.stack && dependencies === 'none'))
    return false;
  return (
    event.log !== pending.log &&
    event.status === pending.status &&
    sameCommandInputs(event, { ...pending, inputs }) &&
    sameStack(event, pending, admitted)
  );
}

/** Only a newly executed runner can change after Host replacement. Keep the service graph and all supporting images pinned. */
function sameStack(
  event: CommandObservation,
  pending: CommandObservation,
  admitted?: RuntimeImage,
) {
  const { stack, inputs } = event;
  const old = pending.stack;
  if (inputs.runtime === pending.inputs.runtime) return isDeepStrictEqual(stack, old);
  if (
    !runtimeImageSchema.safeParse(admitted).success ||
    inputs.runtime !== JSON.stringify(admitted)
  )
    return false;
  if (!stack || !old) return stack === old;
  const image = stack.images[stack.service];
  if (
    !imageDigest.safeParse(image).success ||
    !imageDigest.safeParse(old.images[stack.service]).success
  )
    return false;
  return (
    stack.source === inputs.source &&
    isDeepStrictEqual(stack, { ...old, images: { ...old.images, [stack.service]: image } })
  );
}

function matchesCases(event: CommandObservation, cases: Map<string, string>) {
  const failures = assertions(event);
  if (failures?.length !== cases.size) return false;
  const remaining = new Map(cases);
  return failures.every(
    ({ id, detail }) => !!id && remaining.get(id) === detail && remaining.delete(id),
  );
}

function assertions(event: CommandObservation) {
  try {
    if (
      !event.status ||
      event.status < 0 ||
      event.providerFailure ||
      !latestCommand(event, [event])
    )
      return;
    const text = readFileSync(event.log, 'utf8');
    if (textDigest(text) !== event.digest) return;
    const report = event.stack ? stackReport(text, event.status) : text;
    if (report) return failedAssertions(report);
  } catch {
    // Missing, unreadable or malformed evidence cannot establish an expected regression.
  }
}

function failedAssertions(text: string) {
  const reports = [...text.matchAll(/^TAP version 13$/gm)];
  const [start] = reports;
  if (!start || reports.length !== 1) return;
  const report = text.slice(start.index);
  const parser = new Parser({ strict: true });
  let assertions = 0;
  function observe(stream: Parser) {
    stream.on('assert', () => assertions++);
    stream.on('child', observe);
  }
  observe(parser);
  parser.end(report);
  const result = parser.results;
  if (
    !result ||
    result.bailout ||
    result.plan.start !== 1 ||
    result.plan.end !== result.count ||
    !completeSummary(report, assertions, result.fail) ||
    !result.fail ||
    result.failures.length !== result.fail ||
    result.skip ||
    result.todo
  )
    return;
  return failureDetails(result.failures);
}

function failureDetails(points: NonNullable<Parser['results']>['failures']) {
  const failures = [];
  for (const failure of points) {
    if (!('diag' in failure) || failure.tapError) return;
    const diag = assertion.parse(failure.diag);
    const id =
      diag.location &&
      failure.name &&
      JSON.stringify([failure.name, diag.location.replace(/:\d+:\d+$/, '')]);
    const detail = JSON.stringify({
      error: diag.error,
      operator: diag.operator,
      expected: diag.expected,
      actual: diag.actual,
    });
    failures.push({ id, detail, message: diag.error.split('\n')[0] });
  }
  return failures;
}

const assertion = z.object({
  failureType: z.literal('testCodeFailure'),
  code: z.literal('ERR_ASSERTION'),
  error: z.string(),
  location: z.string().optional(),
  operator: z.string().optional(),
  expected: z.unknown().optional(),
  actual: z.unknown().optional(),
});

/** Compare Node's summary with every observed test point, including nested suite parents. */
function completeSummary(report: string, assertions: number, failures: number) {
  const lines = report.match(
    /^# (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b.*$/gm,
  );
  if (!lines) return false;
  const summary =
    /^# tests (\d+)\n# suites (\d+)\n# pass (\d+)\n# fail (\d+)\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms \d+(?:\.\d+)?$/.exec(
      lines.join('\n'),
    );
  if (!summary) return false;
  const [, tests, suites, passed, failed] = summary;
  return (
    Number(tests) + Number(suites) === assertions &&
    Number(failed) === failures &&
    Number(passed) + failures === Number(tests)
  );
}
