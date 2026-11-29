import type { CheckResult, CheckScope } from './check.js';

/** Require an actual observed result before it can satisfy an operation expectation. */
export function checkMatches(
  result: CheckResult,
  expected: NonNullable<CheckScope['expected']> = 'pass',
) {
  return (
    typeof result.status === 'number' &&
    !result.prerequisite &&
    !result.diagnostic &&
    (result.status === 0) === (expected === 'pass')
  );
}
