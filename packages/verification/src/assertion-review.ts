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
  if (
    !/^# fail 1$/m.test(report) ||
    !/^# cancelled 0$/m.test(report) ||
    !/\n# duration_ms [\d.]+$/m.test(report)
  )
    return;
  const parser = new Parser({ strict: true });
  parser.end(report);
  const result = parser.results;
  if (
    !result ||
    result.bailout ||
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
