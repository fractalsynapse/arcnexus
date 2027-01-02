import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Agent } from '../../../agent/src/index.js';
import { Architecture } from '../../../architecture/src/index.js';
import { reflect, type HostTask } from '../../src/index.js';
import { ArchitectureFixture } from '../fixtures/architecture.js';

import { strictReflection, bindReflection, comparativeProposal } from '../fixtures/reflector.js';

export const suite = { owner: 'execution', level: 'integration', tags: ['regression'] } as const;

function setup(t: TestContext) {
  const { parent } = new ArchitectureFixture(t, false);
  bindReflection(parent);
  parent.capture = {
    ...parent.capture,
    components: {
      ...parent.capture.components,
      registry: { ...parent.capture.components.architecture!, id: 'registry' },
    },
  };
  return parent;
}

function delegated(t: TestContext) {
  const parent = setup(t);
  const actor = {
    component: 'architecture',
    activity: 'updating',
    milestone: 'delivery',
    orderedActivity: true,
  };
  parent.note({ nativeStarted: { ...actor, activation: 'initial' } });
  const request = {
    kind: 'supplier' as const,
    requester: 'delivery',
    owner: 'registry',
    milestone: 'lookup',
    reason: 'Only Registry can publish a revision.',
    evidence: ['proof'],
  };
  parent.note({ feedback: request });
  const sequence = parent.journal.timeline().at(-1)!.sequence;
  parent.note({ feedback: { ...request } });
  parent.note({ supplier: { request, milestone: 'publish' } });
  parent.note({ nativeStarted: { ...actor, activation: 'returned' } });
  return forRequest(t, parent, sequence);
}

function forRequest(t: TestContext, parent: HostTask, sequence: string) {
  const proposal = {
    ...comparativeProposal(sequence, { execution: parent.taskID, sequence }),
    components: ['architecture', 'registry'],
    observations: [sequence],
  };
  const run = () =>
    reflect(parent, new Agent(new Architecture()), 'completed', t.signal, 'delivery');
  return { parent, sequence, proposal, run };
}

function checkHandoff(assignment: unknown, sequence: string) {
  const input = assignment as {
    delegations: { request: string; supplier: string; waitMs: number }[];
  };
  assert.equal(input.delegations.length, 1);
  const [handoff] = input.delegations;
  assert.equal(handoff?.request, sequence);
  assert.equal(handoff.supplier, 'publish');
  assert.ok(handoff.waitMs >= 0);
}

test('milestone Reflection must cover the exact handoff, including a justified permanent boundary', async (t) => {
  const { parent, sequence, proposal, run } = delegated(t);
  const vote = {
    request: sequence,
    foreseeable: true,
    disposition: 'separation',
    proposal: proposal.key,
  };
  let attempt = 0;
  t.mock.method(
    parent,
    'activate',
    async (...[_agent, _selection, data]: Parameters<HostTask['activate']>) => {
      checkHandoff(data.assignment, sequence);
      strictReflection(data, true);
      return {
        summary: 'Keep the independent registry.',
        proposals: [proposal],
        delegationReviews: ++attempt === 1 ? [] : [vote],
      };
    },
  );
  await run();
  assert.equal(attempt, 2);
  const events = parent.observations<{ reflection?: { delegationReviews?: unknown[] } }>();
  assert.deepEqual(events.findLast((e) => e.reflection)?.reflection?.delegationReviews, [vote]);
  await run();
  assert.equal(attempt, 2);
});

test('missing delegation evidence and lost reflected turns block milestone closure and remain retryable', async (t) => {
  const { parent, sequence, proposal, run } = delegated(t);
  const response = {
    summary: 'Keep registry ownership.',
    proposals: [proposal],
    delegationReviews: [
      { request: sequence, foreseeable: false, disposition: 'interface', proposal: proposal.key },
    ],
  };
  const failed = t.mock.method(parent, 'activate', async () => ({ ...response, proposals: [] }));
  await assert.rejects(run, /proposal/i);
  failed.mock.restore();
  const lost = t.mock.method(parent, 'activate', async () => {
    throw Error('worker lost');
  });
  await assert.rejects(run, /worker lost/);
  lost.mock.restore();
  t.mock.method(parent, 'activate', async () => response);
  await run();
  assert.equal(
    parent
      .observations<{ reflectionCompleted?: string }>()
      .filter((e) => e.reflectionCompleted === 'returned').length,
    1,
  );
});

test('Reflection retains local repairs interrupted by a sibling and ignores diagnostics in the other workspace', async (t) => {
  const parent = setup(t);
  const actor = { component: 'architecture', activity: 'updating', milestone: 'registry' };
  const own = { contributionBranch: 'own' };
  const sibling = { contributionBranch: 'sibling' };
  parent.note({ ...own, nativeStarted: { ...actor, activation: 'first' } });
  parent.note({
    ...sibling,
    nativeStarted: { ...actor, milestone: 'provider', activation: 'other' },
  });
  parent.note({ ...own, architectureResponseRepair: 'Keep this repair' });
  parent.note({ ...own, nativeStarted: { ...actor, activation: 'second' } });
  parent.note({ ...sibling, architectureResponseRepair: 'Unrelated repair' });
  const calls = t.mock.method(parent, 'activate', async () => ({
    summary: 'A useful correction',
    proposals: [],
  }));
  await reflect(parent, new Agent(new Architecture()), 'completed', t.signal, 'registry');
  const input = calls.mock.calls[0]!.arguments[2]!.assignment as {
    repairs: { diagnostic: string; retry?: unknown }[];
  };
  assert.deepEqual(
    input.repairs.map((r) => r.diagnostic),
    ['Keep this repair'],
  );
  assert.ok(input.repairs[0]?.retry);
});
