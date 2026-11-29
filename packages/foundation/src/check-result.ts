type CheckObservation = {
  status: number | null | 'not-applicable';
  prerequisite?: string;
  diagnostic?: string;
};

/** Require an actual observed result before it can satisfy an operation expectation. */
export function checkMatches(result: CheckObservation, expected: 'pass' | 'fail' = 'pass') {
  return (
    typeof result.status === 'number' &&
    !result.prerequisite &&
    !result.diagnostic &&
    (result.status === 0) === (expected === 'pass')
  );
}
