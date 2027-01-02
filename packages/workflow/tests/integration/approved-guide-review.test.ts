import assert from 'node:assert/strict';
import test from 'node:test';
import type { Plan } from '../../../direction/src/index.js';
import type { Candidate } from '../../../verification/src/index.js';
import type { TaskEvent, TaskSession, WorkflowServices } from '../../src/services.js';
import { TaskRun } from '../../src/task-run.js';

export const suite = { owner: 'workflow', level: 'integration', tags: ['regression'] } as const;

function guideFixture() {
  const plan: Plan = {
    focus: { purpose: 'Apply the approved guide', objectives: [], constraints: [] },
    milestones: [
      {
        id: 'guide-review',
        owner: 'architecture',
        criteria: [{ id: 'exact-guide', description: 'Match the exact approved guide' }],
        steps: [],
      },
    ],
  };
  const events: TaskEvent[] = [];
  const session: TaskSession = {
    capture: { components: {} } as TaskSession['capture'],
    goal: plan.focus.purpose,
    record: (event) => events.push(event),
    history: () => events,
    finish() {},
    close() {},
  };
  const sequence: string[] = [];
  const candidate: Candidate = { digest: 'assembled-guide-tree', evidence: ['approval'] };
  return { session, sequence, candidate, plan };
}
function acceptance({
  sequence,
  candidate,
  plan,
}: ReturnType<typeof guideFixture>): Pick<WorkflowServices, 'verification' | 'delivery'> {
  return {
    verification: {
      async assess(_session, criteria, assembled) {
        assert.deepEqual(criteria, plan);
        assert.equal(assembled, candidate);
        sequence.push('review');
        return {
          kind: 'accepted',
          candidate: candidate.digest,
          criteria: ['exact-guide'],
          evidence: ['review'],
        };
      },
    },
    delivery: {
      async integrate() {
        sequence.push('publish');
        return { kind: 'merged', commit: 'landed-guide', evidence: [] };
      },
    },
  };
}
function runGuide(fixture: ReturnType<typeof guideFixture>, reviewTree?: string) {
  const { session, sequence, candidate, plan } = fixture;
  const execution = {
    admit: async () => session,
    prepare: async () => void sequence.push('prepare'),
    applyGuide: async () => void sequence.push('check-guide'),
    guideReview: () => plan,
    assemble: async () => candidate,
  };
  const services: WorkflowServices = {
    execution,
    direction: {
      track: async () => '111',
      plan: async () => assert.fail('Guide verification requested Director planning'),
      revise: async () => assert.fail('Guide verification requested a new assignment'),
    },
    agent: { execute: async () => assert.fail('Guide verification scheduled a steward') },
    ...acceptance(fixture),
  };
  return new TaskRun(services, session, { progress() {} }, new AbortController().signal, {
    directory: '.',
    goal: session.goal,
    guide: 'approved-proposal',
    reviewTree,
  }).execute();
}
test('approved guides reach independent review without a generated assignment', async () => {
  const fixture = guideFixture();
  const { sequence } = fixture;
  const result = await runGuide(fixture);
  assert.equal(result.kind, 'merged');
  assert.deepEqual(sequence, ['prepare', 'check-guide', 'review', 'publish']);
});

test('re-review preserves the original rejection and requires a fresh verdict on the unchanged tree', async () => {
  const fixture = guideFixture();
  const { candidate, session, sequence } = fixture;
  session.record({ plan: fixture.plan, position: { completed: 1, activities: {} } });
  const verdict = {
    kind: 'rejected',
    candidate: candidate.digest,
    findings: [
      {
        criterion: 'exact-guide',
        owner: 'architecture',
        reason: 'missing evidence',
        evidence: ['approval'],
      },
    ],
  } as const;
  session.record({ candidate, verdict });
  assert.equal((await runGuide(fixture)).kind, 'blocked');
  sequence.length = 0;
  assert.equal((await runGuide(fixture, candidate.digest)).kind, 'merged');
  assert.deepEqual(sequence, ['prepare', 'check-guide', 'review', 'publish']);
  assert.deepEqual(
    session.history!()
      .filter((e) => 'verdict' in e)
      .map((e) => e.verdict.kind),
    ['rejected', 'accepted'],
  );
});
