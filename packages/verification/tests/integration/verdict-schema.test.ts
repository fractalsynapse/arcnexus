import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import type { Candidate, Verdict } from '../../src/index.js';
import { validateVerdict, verdictResponseSchema } from '../../src/index.js';

export const suite = { owner: 'verification', level: 'integration', tags: ['regression'] } as const;

const verification = {
  tree: 'candidate-tree',
  base: 'staging-base',
  capture: 'approved-capture',
  acceptance: 'captured-acceptance',
  inputs: 'actual-inputs',
};

const candidate: Candidate = { digest: verification.tree, verification, evidence: [] };

const plan = {
  focus: { purpose: 'Review the candidate', objectives: [], constraints: [] },
  milestones: [
    {
      id: 'change',
      owner: 'owner',
      steps: [],
      criteria: [{ id: 'criterion', description: 'The promised behavior works' }],
    },
  ],
};

function accepts(value: unknown, pending = false) {
  const schema = z.fromJSONSchema(
    verdictResponseSchema(pending) as Parameters<typeof z.fromJSONSchema>[0],
    { defaultTarget: 'draft-7' },
  );
  return schema.safeParse(value).success;
}

const accepted: Extract<Verdict, { kind: 'accepted' }> = {
  kind: 'accepted',
  candidate: verification.tree,
  verification,
  feedback: 'The evidence establishes the criterion.',
  criteria: ['criterion'],
  evidence: ['checks.log'],
};

const rejected: Extract<Verdict, { kind: 'rejected' }> = {
  kind: 'rejected',
  candidate: verification.tree,
  verification,
  feedback: 'The promised behavior is still missing.',
  findings: [
    {
      criterion: 'criterion',
      owner: 'owner',
      reason: 'The observed behavior still fails the criterion.',
      evidence: ['checks.log'],
    },
  ],
};

test('the verdict response schema matches both host-validated final verdicts', () => {
  for (const verdict of [accepted, rejected] as const) {
    assert.ok(accepts(verdict));
    assert.doesNotThrow(() => validateVerdict(plan, candidate, verdict));
  }
  assert.equal(verdictResponseSchema(false).type, 'object');
  assert.equal(verdictResponseSchema(true).type, 'object');
  assert.deepEqual((verdictResponseSchema(false).properties as Record<string, any>).kind.enum, [
    'accepted',
    'rejected',
  ]);
});

test('the verdict response schema requires feedback and the checked finding evidence', () => {
  assert.equal(accepts({ ...accepted, feedback: '' }), false);
  assert.equal(
    accepts({
      ...rejected,
      findings: [{ ...rejected.findings[0], evidence: [] }],
    }),
    false,
  );
  assert.equal(accepts({ ...accepted, extra: true }), false);
  assert.equal(accepts({ ...accepted, research: ['report.md'] }), true);
});

test('await-checks is allowed only while project checks are pending', () => {
  assert.equal(accepts({ kind: 'await-checks' }), false);
  assert.equal(accepts({ kind: 'await-checks' }, true), true);
  assert.equal(accepts({ kind: 'await-checks', extra: true }, true), false);
  assert.deepEqual((verdictResponseSchema(true).properties as Record<string, any>).kind.enum, [
    'accepted',
    'rejected',
    'await-checks',
  ]);
});
