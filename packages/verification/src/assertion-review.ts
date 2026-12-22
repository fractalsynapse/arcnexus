import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { Parser } from 'tap-parser';
import { stackReport, type CommandObservation } from '../../execution/src/index.js';
import { textDigest } from '../../foundation/src/index.js';
import { isDeepStrictEqual } from 'node:util';
import { applicableCommand, sameCommandInputs } from './identity.js';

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
  try {
    const { log } = event;
    const text = readFileSync(log, 'utf8');
    const digest = textDigest(text);
    if (digest !== event.digest) return;
    const report = event.stack ? stackReport(text, expected.status) : text;
    if (!report) return;
    const failure = failedAssertion(report);
    if (!failure) return;
    const review = { log, digest, failures: [failure] };
    if (applicableCommand({ ...event, expected }, [event], review)) return expected;
  } catch {
    // Missing, unreadable or malformed evidence cannot establish an expected regression.
  }
}

function failedAssertion(text: string) {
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
    !completeSummary(report, assertions) ||
    result.fail !== 1 ||
    result.failures.length !== 1 ||
    result.skip ||
    result.todo
  )
    return;
  const [failure] = result.failures;
  if (!failure || !('diag' in failure) || failure.tapError) return;
  return assertion.safeParse(failure.diag).data?.error.split('\n')[0];
}

const assertion = z.object({
  failureType: z.literal('testCodeFailure'),
  code: z.literal('ERR_ASSERTION'),
  error: z.string(),
});

/** Compare Node's summary with every observed test point, including nested suite parents. */
function completeSummary(report: string, assertions: number) {
  const lines = report.match(
    /^# (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b.*$/gm,
  );
  if (!lines) return false;
  const summary =
    /^# tests (\d+)\n# suites (\d+)\n# pass (\d+)\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms \d+(?:\.\d+)?$/.exec(
      lines.join('\n'),
    );
  if (!summary) return false;
  const [, tests, suites, passed] = summary;
  return Number(tests) + Number(suites) === assertions && Number(passed) + 1 === Number(tests);
}
