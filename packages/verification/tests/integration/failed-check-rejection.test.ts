import assert from 'node:assert/strict';
import test from 'node:test';
import { RecoveredAssessment } from '../fixtures/recovered-assessment.js';

export const suite = { owner: 'verification', level: 'integration', tags: ['regression'] } as const;

test('VI-3a: failed required checks keep the Reviewer idle until the repaired candidate passes', async (context) => {
  const fixture = new RecoveredAssessment(context);
  await fixture.interrupt();
  const historical = structuredClone(fixture.checks);
  const current = fixture.advance('required');
  fixture.resume(current, current);
  fixture.checkState = { status: 1 };
  const failed = await fixture.run();
  assert.equal(fixture.requests.length, 1, 'required checks failed before review');
  assert(failed.kind === 'check-failed', JSON.stringify(failed));
  assertFailedEvidence(fixture, historical, failed.checks, failed.evidence);

  fixture.resume(current, current, fixture.changeCandidate());
  fixture.checkState = { status: 0 };
  const corrected = await fixture.assemble();
  const accepted = await fixture.run(corrected);
  assert(accepted.kind === 'accepted', JSON.stringify(accepted));
  assert.equal(accepted.candidate, corrected.digest);
  assert.equal(accepted.verification?.base, current.source.revision);
  assert.equal(fixture.requests.length, 2);
  const review = fixture.requests.at(-1)!;
  const checks = (review.assignment as { checks: typeof fixture.checks }).checks;
  assert.deepEqual(
    checks.map(({ id }) => id),
    current.project.checks!.acceptance,
  );
  assert(checks.every(({ status }) => status === 0));
  fixture.assertHistory(review);
});

/** Compare exact observations and authorized logs rather than assuming a numeric exit was recorded. */
function assertFailedEvidence(
  fixture: RecoveredAssessment,
  historical: typeof fixture.checks,
  failed: readonly (typeof fixture.checks)[number][],
  evidence: readonly string[],
) {
  assert.deepEqual(fixture.checks.slice(0, historical.length), historical);
  assert.deepEqual(failed, fixture.checks.slice(historical.length));
  assert.deepEqual(
    failed.map(({ id }) => id),
    ['required', 'newly-required'],
  );
  assert.deepEqual(
    evidence,
    failed.map(({ log }) => log),
  );
  for (const check of failed) {
    assert.equal(check.status, 1);
    assert(fixture.task.evidence.includes(check.log));
    const log = fixture.task.readFile(check.log).text;
    assert(log.startsWith('Controlled check: '));
    const observation = JSON.parse(log.slice('Controlled check: '.length));
    assert.deepEqual(observation.result, { status: 1 });
    assert.deepEqual(observation.operation.args, check.args);
  }
}

test('a provider startup failure is a recoverable hold without a check exit or a verdict', async (t) => {
  const fixture = new RecoveredAssessment(t);
  fixture.checkState = {
    status: null,
    diagnostic:
      'Docker test network unavailable: all predefined address pools have been fully subnetted',
    providerFailure: 'test-stack',
  };
  const result = await fixture.run();
  assert(result.kind === 'blocked');
  assert.equal(result.providerFailure, 'test-stack');
  assert.match(result.reason, /all predefined address pools/);
  assert.equal(fixture.checks[0]?.status, null);
  assert.equal(fixture.requests.length, 0);
});
