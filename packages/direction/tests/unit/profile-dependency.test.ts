import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import { decodeDirectorResponse, type Plan } from '../../src/index.js';

export const suite = { owner: 'direction', level: 'unit', tags: ['regression'] } as const;

const focus = { purpose: 'Deliver', objectives: ['Improve'], constraints: ['Preserve authority'] };
const profile = {
  role: 'steward',
  profile: 'steward',
  instructions: 'Check existing coverage.',
  operations: [],
  standards: [],
};
const activities = {
  documentation: profile,
  testing: profile,
  implementation: profile,
  review: profile,
  research: profile,
};
const capture = {
  project: { architect: { component: 'consumer' } },
  source: { files: [] },
  components: {
    consumer: {
      id: 'consumer',
      purpose: 'Consumer',
      owns: ['consumer'],
      dependencies: {
        requires: [{ capability: 'closing-report', when: ['fixture'] }],
      },
      activityFlow: {
        sequence: ['implementation', 'review'],
        sequences: {
          fixture: {
            purpose: 'Fixture contribution',
            sequence: ['testing', 'implementation', 'review'],
          },
          amendment: { purpose: 'Contract only', contractOnly: true, sequence: ['review'] },
        },
        requested: ['research'],
      },
      activities,
    },
    supplier: {
      id: 'supplier',
      purpose: 'Supplier',
      owns: ['supplier'],
      dependencies: { provides: ['balances'], delivers: ['closing-report'] },
      activityFlow: { sequence: ['implementation', 'review'], requested: [] },
      activities,
    },
  },
  contracts: [],
} as unknown as Capture;

function assignment(id: string, owner: string, dependsOn: string[] = []) {
  return {
    id,
    owner,
    intent: `Deliver ${id}`,
    criteria: [{ id: `${id}-coverage`, description: `${id} behavior is covered` }],
    dependsOn,
  };
}

function plan(...milestones: unknown[]): Plan {
  const result = decodeDirectorResponse(
    { kind: 'plan', plan: { focus, milestones } },
    undefined,
    capture,
  );
  assert.equal(result.kind, 'plan');
  if (result.kind !== 'plan') throw new Error('Expected a Plan');
  return result.plan;
}

test('DI-1 explicit named sequence selects its declared steps', () => {
  const result = plan(
    assignment('supplier', 'supplier'),
    assignment('report', 'consumer', ['supplier']),
  );
  const report = result.milestones.find(({ id }) => id === 'report');
  assert.equal(report?.sequence, undefined);
  assert.deepEqual(
    report?.steps.map(({ activity }) => activity),
    ['implementation', 'review'],
  );

  const fixture = plan(assignment('supplier', 'supplier'), {
    ...assignment('report', 'consumer'),
    sequence: 'fixture',
  });
  assert.deepEqual(
    fixture.milestones.find(({ id }) => id === 'report')?.steps.map(({ activity }) => activity),
    ['testing', 'implementation', 'review'],
  );
});

test('DI-1 sequence and contribution aliases must agree', () => {
  assert.throws(
    () =>
      plan({ ...assignment('report', 'consumer'), sequence: 'fixture', contribution: 'amendment' }),
    /conflicts/i,
  );
  assert.throws(
    () => plan({ ...assignment('report', 'consumer'), sequence: 'absent' }),
    /unknown contribution/i,
  );
});

test('DI-6 capability profiles link a single provider and require an explicit choice for ambiguity', () => {
  const consumer = { ...assignment('report', 'consumer'), sequence: 'fixture' };
  assert.throws(() => plan(consumer), /closing-report/);
  const linked = plan(assignment('supplier', 'supplier'), consumer);
  assert.ok(linked.milestones.find(({ id }) => id === 'report')?.dependsOn?.includes('supplier'));
  assert.throws(
    () => plan(assignment('supplier', 'supplier'), assignment('other', 'supplier'), consumer),
    /name one of supplier, other/i,
  );
  const explicit = plan(assignment('supplier', 'supplier'), assignment('other', 'supplier'), {
    ...consumer,
    dependsOn: ['other'],
  });
  assert.deepEqual(explicit.milestones.find(({ id }) => id === 'report')?.dependsOn, ['other']);
});
