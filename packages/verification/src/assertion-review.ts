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

type Prediction = NonNullable<CommandObservation['expected']>;
interface PredictedCase extends Prediction {
  id: string;
  detail: string;
  command: string;
  evidence: string;
  fixture?: string;
}
export interface PredictionReview {
  prediction?: Prediction;
  cases: PredictedCase[];
  reason?: string;
  expected?: unknown;
  actual?: unknown;
  next?: string;
}

/** Refuse incomplete or mismatched reports with facts the caller can act on. */
function refuse(
  reason: string,
  expected: unknown,
  actual: unknown,
  cases: PredictedCase[] = [],
): PredictionReview {
  const next = ['assertion', 'cases', 'criterion', 'prediction'].includes(reason)
    ? 'Compare the original intent and named failures. Correct the test or request a scope decision.'
    : 'Restore the captured inputs and rerun the authorized check. Report unavailable prerequisites with this evidence.';
  return { reason, expected, actual, cases, next };
}

/** Corroborate one predicted Node assertion against the original, complete TAP report. */
export function reviewRegression(
  event: CommandObservation,
  expected: CommandObservation['expected'],
  history: readonly CommandObservation[],
): PredictionReview {
  if (
    !expected?.intent.trim() ||
    !expected.assertion.trim() ||
    !isDeepStrictEqual(event.expected, expected)
  )
    return refuse('prediction', expected, event.expected);
  if (event.status !== expected.status) return refuse('status', expected.status, event.status);
  const first = history.find(
    (prior) => prior.status !== null && prior.status > 0 && sameCommandInputs(prior, event),
  );
  if (first && !isDeepStrictEqual(first.expected, expected))
    return refuse('prediction', first.expected, expected);
  return matchAssertions(event, expected);
}

function matchAssertions(event: CommandObservation, expected: Prediction): PredictionReview {
  const failures = assertions(event);
  if (!failures) return refuse('report', 'complete retained TAP', event.log);
  const { additional = [], ...primary } = expected;
  const all = [primary, ...additional];
  const byMessage = new Map(all.map((p) => [p.assertion, p]));
  if (all.length !== failures.length || byMessage.size !== all.length)
    return refuse('assertion', expected, failures);
  const cases: PredictedCase[] = [];
  for (const { message, id, detail } of failures) {
    const predicted = byMessage.get(message ?? '');
    if (!predicted || !predicted.intent.trim() || predicted.status !== event.status)
      return refuse('assertion', expected, failures);
    byMessage.delete(predicted.assertion);
    if (id)
      cases.push({
        ...predicted,
        id,
        detail,
        command: event.command,
        evidence: event.log,
        fixture: event.inputs.postgresql?.fixture,
      });
  }
  return { prediction: expected, cases };
}

export function confirmedRegression(...args: Parameters<typeof reviewRegression>) {
  return reviewRegression(...args).prediction;
}

/** Cross-criterion reconciliation needs the accepted assignment's criteria from the Host. */
export function reviewPredictions(
  pending: CommandObservation,
  prior: readonly CommandObservation[],
  fresh?: CommandObservation,
  runtime?: RuntimeImage,
  criteria?: readonly string[],
): PredictionReview {
  const anchor = prior.find((e) => e.command === pending.command)?.expected;
  if (!anchor || pending.expected || !prior.some((e) => e.inputs.source === pending.inputs.source))
    return refuse('prediction', pending.command, pending.log);
  const result = collectCases(prior, pending, anchor, criteria);
  if (result.reason) return result;
  const { cases } = result;
  const mismatch = compareCases(pending, cases);
  if (mismatch) return mismatch;
  if (fresh) {
    const failure = compareFresh(fresh, pending, anchor, cases, runtime);
    if (failure) return failure;
  }
  return { prediction: anchor, cases };
}

function collectCases(
  prior: readonly CommandObservation[],
  pending: CommandObservation,
  anchor: Prediction,
  criteria?: readonly string[],
): PredictionReview {
  const cases: PredictedCase[] = [];
  for (const event of prior) {
    const item = reviewRegression(event, event.expected, []);
    if (!item.prediction) return item;
    if (
      criteria
        ? !criteria.includes(item.prediction.intent)
        : !isDeepStrictEqual(item.prediction, anchor)
    )
      return refuse('criterion', criteria ?? anchor, item.prediction, cases);
    if (!sameEnvironment(event, pending))
      return refuse('environment', pending.inputs, event.inputs, cases);
    const current = item.cases[0];
    if (!current || cases.some((c) => c.id === current.id))
      return refuse('cases', 'distinct identified tests', item.cases, cases);
    cases.push(current);
  }
  if (cases.length < 2) return refuse('cases', 'independent corroboration', cases);
  return { cases };
}

export function reconciledRegression(...args: Parameters<typeof reviewPredictions>) {
  return reviewPredictions(...args).prediction;
}

/** Fail closed on the actual changed field, including an unexpected supporting image. */
function compareFresh(
  event: CommandObservation,
  pending: CommandObservation,
  anchor: Prediction,
  cases: PredictedCase[],
  runtime?: RuntimeImage,
) {
  if (event.status !== pending.status) return refuse('status', pending.status, event.status, cases);
  if (!isDeepStrictEqual(event.expected, anchor))
    return refuse('prediction', anchor, event.expected, cases);
  if (event.log === pending.log) return refuse('evidence', 'fresh observation', event.log, cases);
  if (!newObservation(event, pending, runtime)) {
    for (const key of Object.keys(pending.inputs) as (keyof CommandObservation['inputs'])[]) {
      if (!isDeepStrictEqual(event.inputs[key], pending.inputs[key]) && key !== 'runtime')
        return refuse(key, pending.inputs[key], event.inputs[key], cases);
    }
    if (
      event.inputs.runtime !== pending.inputs.runtime &&
      event.inputs.runtime !== JSON.stringify(runtime)
    )
      return refuse('runtime', runtime, event.inputs.runtime, cases);
    if (!isDeepStrictEqual(event.stack, pending.stack))
      return refuse('stack', pending.stack, event.stack, cases);
    return refuse('command', [pending.command, pending.cwd], [event.command, event.cwd], cases);
  }
  return compareCases(event, cases);
}

function compareCases(event: CommandObservation, cases: PredictedCase[]) {
  const failures = assertions(event);
  if (!failures) return refuse('report', 'complete retained TAP', event.log, cases);
  const remaining = new Map(cases.map((c) => [c.id, c]));
  for (const failure of failures) {
    const item = failure.id && remaining.get(failure.id);
    if (!item) return refuse('cases', [...remaining.keys()], failure, cases);
    if (item.detail !== failure.detail) return refuse('assertion', item.detail, failure, cases);
    remaining.delete(item.id);
  }
  if (remaining.size) return refuse('cases', [...remaining.keys()], failures, cases);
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
