import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import {
  activities,
  decodeDirectorResponse,
  decodeRevisionResponse,
  scheduledSupplier,
  type Plan,
  type RevisionRequest,
} from '../../src/index.js';

export const suite = { owner: 'direction', level: 'unit', tags: ['regression'] } as const;

const focus = { purpose: 'Deliver', objectives: ['Improve'], constraints: ['Preserve authority'] };
const profile = {
  role: 'steward',
  profile: 'steward',
  instructions: 'Check existing coverage.',
  operations: [],
  standards: [],
};
const sequence = ['documentation', 'record-handoff', 'schema-check'];
const components = Object.fromEntries(
  ['consumer', 'supplier', 'observer', 'host'].map((id) => [
    id,
    {
      id,
      purpose: id,
      owns: id === 'consumer' ? [id, '.arc/architecture'] : [id],
      activityFlow: {
        sequence: id === 'observer' ? [] : id === 'host' ? ['record-handoff'] : sequence,
        requested: ['research'],
        sequences: {
          fixture: { purpose: 'Prepare public test inputs', sequence: ['schema-check'] },
          amendment: { purpose: 'Contract only', contractOnly: true, sequence: ['schema-check'] },
        },
      },
      activities: {
        documentation: profile,
        'record-handoff': { ...profile, profile: undefined, executor: 'host' },
        'schema-check': profile,
        research: profile,
      },
    },
  ]),
);
const catalogPaths = [
  '.arc/architecture/project.yaml',
  '.arc/architecture/components/consumer.yaml',
];
const capture = {
  project: { architect: { component: 'consumer' } },
  source: { files: [...catalogPaths, 'consumer/source.ts', '.arc/architecture/other.yaml'] },
  components,
  contracts: [{ file: 'consumer/contract.md', owner: 'consumer' }],
} as unknown as Capture;

function assignment(id: string, owner = id, dependsOn: string[] = []) {
  return {
    id,
    owner,
    intent: `Deliver ${id} evidence`,
    criteria: [{ id: `${id}-coverage`, description: `${id} behavior is covered` }],
    dependsOn,
  };
}

function decode(...milestones: unknown[]) {
  const result = decodeDirectorResponse(
    { kind: 'plan', plan: { focus, milestones } },
    undefined,
    capture,
  );
  assert.equal(result.kind, 'plan');
  if (result.kind !== 'plan') throw new Error('Expected a Plan');
  return result.plan;
}

test('DI-1: Direction admits the complete declared sequence and reserves requested activities', () => {
  const plan = decode(assignment('supplier'), assignment('consumer', 'consumer', ['supplier']));
  const milestone = plan.milestones[1]!;
  assert.deepEqual(
    milestone.steps.map(({ activity }) => activity),
    sequence,
  );
  assert.deepEqual(milestone.criteria, assignment('consumer').criteria);
  assert.equal(milestone.intent, assignment('consumer').intent);
  assert.deepEqual(milestone.dependsOn, ['supplier']);
  assert(milestone.steps.every(({ inapplicable, checklist }) => !inapplicable && checklist.length));
});

test('DI-1: Director cannot select, omit or reorder sequence activities or supply host dispositions', () => {
  for (const fields of [
    { steps: [{ activity: 'documentation', inapplicable: 'No changes', checklist: [] }] },
    { activities: ['research', 'documentation'] },
    { sequence: ['schema-check', 'documentation'] },
    { inapplicable: 'No changes' },
  ])
    assert.throws(
      () => decode({ ...assignment('consumer'), ...fields }),
      /not permitted|host-owned|sequence/i,
    );
  assert.throws(() => decode(assignment('observer')), /no.*sequence/i);
});

test('DI-1: a configured Host checkpoint does not cover engineering acceptance alone', () => {
  assert.throws(() => decode(assignment('host')), /needs an applicable steward step/i);
});

test('DI-1: each dependency names a distinct assignment', () => {
  for (const dependencies of [['consumer'], ['missing'], ['supplier', 'supplier']]) {
    assert.throws(
      () => decode(assignment('supplier'), assignment('consumer', 'consumer', dependencies)),
      /dependency/i,
    );
  }
});

function supplierRevision(accepted: Plan, ...milestones: unknown[]) {
  const request: RevisionRequest = {
    acceptedPlan: '/evidence/accepted.json',
    retainedEvidence: '/evidence/retained.json',
    position: { completed: 0, activities: { consumer: 1 } },
    finding: {
      kind: 'supplier',
      milestone: 'supplier',
      requester: 'consumer',
      owner: 'supplier',
      reason: 'Need contract evidence',
      evidence: [],
    },
  };
  return decodeRevisionResponse({ kind: 'plan', plan: { milestones } }, capture, accepted, request);
}

test('DI-5: an assignment revision preserves the requester activity prefix and binds a new supplier', () => {
  const accepted = decode(assignment('consumer'));
  const supplier = assignment('supplier');
  const consumer = {
    id: 'consumer',
    intent: 'Verify the completed supplier contribution',
    dependsOn: ['supplier'],
  };
  const revised = supplierRevision(accepted, supplier, consumer);
  assert(revised.kind === 'plan');
  assert.deepEqual(
    revised.plan.milestones[0]?.steps.map(({ activity }) => activity),
    sequence,
  );
  assert.deepEqual(revised.plan.milestones[1]?.steps, accepted.milestones[0]?.steps);
  assert.equal(revised.plan.milestones[1]?.criteria, accepted.milestones[0]?.criteria);
  assert.equal(revised.plan.milestones[1]?.intent, consumer.intent);
  assert.throws(
    () => supplierRevision(accepted, supplier, { ...consumer, steps: [] }),
    /not permitted|host-owned/i,
  );
});

test('DI-21: an existing dependency cannot be removed from a pending assignment', () => {
  const accepted = decode(assignment('supplier'), assignment('consumer', 'consumer', ['supplier']));
  const request: RevisionRequest = {
    acceptedPlan: '/evidence/accepted.json',
    retainedEvidence: '/evidence/retained.json',
    position: { completed: 1, activities: { consumer: 1 } },
    finding: {
      kind: 'answer',
      question: 'Which public interface?',
      answer: 'The existing one.',
      evidence: [],
    },
  };
  assert.throws(
    () =>
      decodeRevisionResponse(
        { kind: 'plan', plan: { milestones: [{ id: 'consumer', dependsOn: [] }] } },
        capture,
        accepted,
        request,
      ),
    /preserve accepted dependencies/,
  );
});

test('DI-24: an escalation can request a human decision without scheduling a supplier', () => {
  const accepted = decode(assignment('consumer'));
  const question = {
    kind: 'question',
    question: 'Which approved interface should own this behavior?',
    evidence: ['/evidence/conflict.log'],
  };
  assert.deepEqual(
    decodeRevisionResponse(question, capture, accepted, {
      acceptedPlan: '/evidence/accepted.json',
      retainedEvidence: '/evidence/retained.json',
      position: { completed: 0, activities: { consumer: 1 } },
      finding: {
        kind: 'escalation',
        requester: 'consumer',
        reason: 'The captured contracts conflict.',
        question: question.question,
        criteria: ['consumer-coverage'],
        evidence: question.evidence,
      },
    }),
    question,
  );
});

/** Retain the existing completed documentation and recorded legacy dispositions. */
function historicalConsumer(): Plan['milestones'][number] {
  const { id, owner, criteria } = assignment('consumer');
  return {
    id,
    owner,
    criteria,
    steps: activities.map((activity) => ({
      activity,
      checklist:
        activity === 'documentation'
          ? [{ id: activity, criteria: [criteria[0]!.id], expected: 'Retain documented coverage' }]
          : [],
      ...(activity !== 'documentation' && { inapplicable: 'Historical accepted disposition' }),
    })),
  };
}

test('DI-5: a new supplier in a historical plan starts the current complete sequence', () => {
  const original = historicalConsumer();
  const accepted = { focus, milestones: [original] };
  const pending = { id: original.id, steps: original.steps.slice(1) };
  assert.throws(
    () => supplierRevision(accepted, { ...assignment('supplier'), steps: original.steps }, pending),
    /not permitted/i,
  );
  const revised = supplierRevision(accepted, assignment('supplier'), pending);
  assert(revised.kind === 'plan');
  assert.deepEqual(
    revised.plan.milestones[0]?.steps.map(({ activity }) => activity),
    sequence,
  );
  assert.deepEqual(revised.plan.milestones[1], original);
});

test('DI-21: later revisions keep both accepted dialects at their recorded positions', () => {
  const original = historicalConsumer();
  const pending = { id: original.id, steps: original.steps.slice(1) };
  const accepted = supplierRevision(
    { focus, milestones: [original] },
    assignment('supplier'),
    pending,
  );
  assert(accepted.kind === 'plan');
  const next = decodeRevisionResponse(
    { kind: 'plan', plan: { milestones: [{ id: 'supplier' }, pending] } },
    capture,
    accepted.plan,
    {
      acceptedPlan: '/evidence/accepted.json',
      retainedEvidence: '/evidence/retained.json',
      position: { completed: 0, activities: { consumer: 1 } },
      finding: {
        kind: 'answer',
        question: 'Which interface?',
        answer: 'The accepted interface.',
        evidence: [],
      },
    },
  );
  assert.deepEqual(next, accepted);
});

test('DI-5: a completed supplier must cover the linked contract criterion', () => {
  const plan = decode(assignment('supplier'), assignment('consumer'));
  const request = {
    kind: 'supplier' as const,
    requester: 'consumer',
    owner: 'supplier',
    milestone: 'supplier',
    reason: 'The public contract must return the promised observation.',
    evidence: [],
  };
  assert.equal(scheduledSupplier(plan, plan, request, 1, new Map(), capture), undefined);
  const unrelated = { ...request, criterion: 'different-coverage' };
  const qualifying = { ...request, criterion: 'supplier-coverage' };
  assert.equal(scheduledSupplier(plan, plan, unrelated, 1, new Map(), capture), undefined);
  assert.equal(scheduledSupplier(plan, plan, qualifying, 1, new Map(), capture), 'supplier');
  const failedCheck = {
    owner: 'consumer',
    activity: 'implementation',
    id: 'npm test',
    expected: 'pass',
    status: 1,
    log: 'failure.log',
  } as const;
  const pending = { ...qualifying, failedCheck };
  assert.equal(scheduledSupplier(plan, plan, pending, 0, new Map(), capture), 'supplier');
});

test('DI-1 selects a complete captured contribution and refuses invented types', () => {
  const supplied = { ...assignment('supplier'), contribution: 'fixture' };
  const [entry] = decode(supplied).milestones;
  assert.deepEqual(
    entry!.steps.map((step) => step.activity),
    ['schema-check'],
  );
  assert.throws(() => decode({ ...supplied, contribution: 'absent' }), /unknown contribution/i);
  assert.throws(() => decode({ ...supplied, steps: [] }), /not permitted/);
});

test('DI-1 supplier insertion preserves the selected contribution on the returning assignment', () => {
  const accepted = decode({ ...assignment('consumer'), contribution: 'fixture' });
  const consumer = { id: 'consumer', dependsOn: ['supplier'] };
  const result = supplierRevision(accepted, assignment('supplier'), consumer);
  assert(result.kind === 'plan');
  assert.equal(result.plan.milestones[1]?.contribution, 'fixture');
  assert.deepEqual(result.plan.milestones[1]?.steps, accepted.milestones[0]?.steps);
  assert.throws(
    () =>
      supplierRevision(accepted, assignment('supplier'), { ...consumer, contribution: 'other' }),
    /not permitted/,
  );
});

test('Direction binds only registered owned contracts and distinct paused producers', () => {
  const contract = 'consumer/contract.md';
  const requester = { ...assignment('consumer'), contract };
  const supplier = { ...assignment('supplier'), checkpointFrom: requester.id };
  const plan = decode(requester, supplier);
  assert.equal(plan.milestones[0]?.contract, contract);
  assert.equal(plan.milestones[1]?.checkpointFrom, requester.id);
  assert.throws(() => decode(requester, { ...supplier, contract }), /registered owner/);
  assert.throws(
    () => decode({ ...requester, contract: 'consumer/unregistered.md' }),
    /registered owner/,
  );
  assert.throws(
    () => decode(requester, { ...supplier, dependsOn: [requester.id] }),
    /paused requester/,
  );
  assert.throws(
    () => decode(requester, { ...supplier, checkpointFrom: 'absent' }),
    /paused requester/,
  );
  assert.throws(() => decode({ ...requester, approval: 'approve' }), /not permitted/);
});

test('Director can request scoped catalog review only for the existing owned definitions', () => {
  const review = { ...assignment('consumer'), catalogPaths };
  assert.deepEqual(decode(review).milestones[0]?.catalogPaths, catalogPaths);
  for (const paths of [
    [],
    ['.arc/architecture/other.yaml'],
    ['consumer/source.ts'],
    ['.arc/architecture/components/missing.yaml'],
    [...catalogPaths, ...catalogPaths],
  ])
    assert.throws(() => decode({ ...review, catalogPaths: paths }));
  assert.throws(() => decode({ ...assignment('supplier'), catalogPaths }));
  assert.throws(() => decode({ ...review, contract: 'consumer/contract.md' }));
  assert.throws(() => decode(review, { ...review, id: 'duplicate' }));
});

test('DI-1: reject transitive dependence on the producer paused for this checkpoint', () => {
  const supplier = { ...assignment('supply', 'supplier', ['bridge']), checkpointFrom: 'requester' };
  assert.throws(
    () =>
      decode(
        assignment('requester', 'consumer'),
        assignment('bridge', 'supplier', ['requester']),
        supplier,
      ),
    /paused requester/,
  );
});

test('two assignments cannot each require the other to be the paused producer', () => {
  const consumer = { ...assignment('consumer'), checkpointFrom: 'supplier' };
  const supplier = { ...assignment('supplier'), checkpointFrom: 'consumer' };
  assert.throws(() => decode(consumer, supplier), /paused requester/);
});

test('DI-1 contract-only paths require a registered amendment and preserve the ordinary default', () => {
  const item = { ...assignment('consumer'), contribution: 'amendment' };
  assert.throws(() => decode(item), /contract/i);
  const approved = decode({ ...item, contract: 'consumer/contract.md' });
  assert.deepEqual(
    approved.milestones[0]?.steps.map((s) => s.activity),
    ['schema-check'],
  );
  assert.equal(decode(assignment('consumer')).milestones[0]?.steps.length, sequence.length);
});

test('DI-6 stable graph order accepts forward edges and refuses a dependency cycle', () => {
  const work = assignment('apply', 'consumer', ['income']);
  const sibling = assignment('search', 'consumer');
  const input = assignment('income', 'supplier');
  assert.deepEqual(
    decode(work, sibling, input).milestones.map((node) => node.id),
    ['search', 'income', 'apply'],
  );
  assert.throws(() => decode(work, { ...input, dependsOn: ['apply'] }), /cyclic dependency/i);
});

function deliveryScope() {
  return {
    ...capture,
    components: {
      ...capture.components,
      supplier: {
        ...capture.components.supplier!,
        dependencies: { provides: ['balances'], delivers: ['closing-report'] },
      },
      consumer: {
        ...capture.components.consumer!,
        dependencies: {
          requires: [
            { capability: 'balances' },
            { capability: 'closing-report', when: ['fixture'] },
          ],
        },
      },
    },
  };
}

test('DI-6 available capabilities need no delivery and missing ones require a real provider', () => {
  const scoped = deliveryScope();
  const plan = (...milestones: unknown[]) =>
    decodeDirectorResponse({ kind: 'plan', plan: { focus, milestones } }, undefined, scoped);
  const work = assignment('report', 'consumer');
  const correction = { ...work, contribution: 'fixture' };
  const input = assignment('accounts', 'supplier');
  assert.equal(plan(work).kind, 'plan');
  const linked = plan(input, correction);
  assert.equal(linked.kind, 'plan');
  if (linked.kind === 'plan')
    assert.ok(
      linked.plan.milestones.find(({ id }) => id === 'report')?.dependsOn?.includes('accounts'),
    );
  assert.throws(() => plan(correction), /closing-report/);
  assert.throws(
    () => plan(work, { ...correction, id: 'fix', dependsOn: ['report'] }),
    /closing-report/,
  );
  assert.equal(plan(input, { ...correction, dependsOn: ['accounts'] }).kind, 'plan');
});

test('DI-6 a behavior must link the exact effect to the writer and its own acceptance before dispatch', () => {
  const scoped = deliveryScope();
  const input = assignment('accounts', 'supplier');
  const work = assignment('export', 'consumer', ['accounts']);
  const effect = { capability: 'balances', writer: 'accounts', criterion: 'accounts-coverage' };
  const submit = (requirement: typeof effect) => {
    const behavior = {
      before: 'A refund is pending',
      action: 'Export the adjusted invoice',
      after: 'The refund appears once',
      effects: [requirement],
    };
    return decodeDirectorResponse(
      { kind: 'plan', plan: { focus, milestones: [input, { ...work, behavior }] } },
      undefined,
      scoped,
    );
  };
  assert.equal(submit(effect).kind, 'plan');
  assert.throws(() => submit({ ...effect, criterion: 'export-coverage' }), /criterion/);
  assert.throws(() => submit({ ...effect, writer: 'export' }), /writer/);
  assert.throws(() => submit({ ...effect, capability: 'unregistered' }), /capability/);
});

test('a captured behavior requirement rejects a plan with only a broad capability and no observable transition', () => {
  const scoped = { ...capture, project: { ...capture.project, requireBehavior: true } };
  const submit = (behavior?: unknown) =>
    decodeDirectorResponse(
      {
        kind: 'plan',
        plan: { focus, milestones: [{ ...assignment('export', 'consumer'), behavior }] },
      },
      undefined,
      scoped,
    );
  assert.throws(() => submit(), /behavior/);
  assert.throws(
    () => submit({ before: ' ', action: 'Export', after: 'Invoice', effects: [] }),
    /behavior/,
  );
});

test('DI-1 reject a requester waiting on a client of its private supplier', () => {
  const supplier = { ...assignment('handoff', 'supplier'), checkpointFrom: 'requester' };
  const client = assignment('client', 'supplier', ['handoff']);
  assert.throws(
    () => decode(supplier, client, assignment('requester', 'consumer', ['client', 'handoff'])),
    /handoff|paused requester/,
  );
});
