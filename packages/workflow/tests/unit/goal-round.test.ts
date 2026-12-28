import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import { activities, type StandingGoalEvidence } from '../../../direction/src/index.js';
import {
  Workflow,
  type StandingGoal,
  type TaskEvent,
  type TaskInput,
  type TaskSession,
  type WorkflowServices,
} from '../../src/index.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

const ids = ['checkpoint', 'ownership', 'inspect', 'tests', 'delivery'];
const goals: StandingGoal[] = ids.map((id, index) => ({
  id,
  priority: index + 1,
  body: `# ${id}\nMeasure the current staging revision.\n`,
}));
const signal = new AbortController().signal;
const criterion = {
  id: 'coverage',
  description: 'Cover the requirement missing from the green suite',
};
const gapPlan = {
  focus: {
    purpose: 'Cover a requirement',
    objectives: ['Add the regression'],
    constraints: ['Stay in scope'],
  },
  milestones: [
    {
      id: 'coverage-gap',
      owner: 'checkpoint',
      criteria: [criterion],
      steps: activities.map((activity) => ({
        activity,
        ...(activity === 'testing'
          ? {
              checklist: [
                {
                  id: 'regression',
                  criteria: [criterion.id],
                  expected: 'Exercise the missing case',
                },
              ],
            }
          : { checklist: [], inapplicable: 'Outside the fixture' }),
      })),
    },
  ],
};

/** Exercise Direction's decision after each measured standing goal. */
class RoundScenario {
  readonly admissions: TaskInput[] = [];
  readonly parents: Array<string | undefined> = [];
  readonly completed: number[] = [];
  readonly assessments: string[] = [];
  readonly activations: string[] = [];
  readonly repairs: string[] = [];
  private round = 1;

  /** Supply a host check result and choose whether green evidence hides a gap. */
  constructor(
    private readonly hasEvidence = true,
    private readonly greenGap = false,
    private readonly receiptScoped = false,
  ) {}

  private readonly services: WorkflowServices = {
    execution: {
      round: () => ({
        id: this.round,
        goals,
        receiptScoped: this.receiptScoped,
        finish: () => this.complete(),
      }),
      admit: async (input, _signal, parent) => {
        this.parents.push(parent?.goal);
        return this.admit(input);
      },
      observeGoal: (session) => ({
        revision: 'current-staging',
        source: session.capture.source,
        recentChanges: ['a previous goal merged on staging'],
      }),
      assemble: async () => ({ digest: 'verified-candidate', evidence: [] }),
    },
    direction: {
      plan: async (session, _signal, measured) => this.assess(session, measured),
      revise: async (_session, _plan, feedback, _signal, measured) => {
        assert(feedback.kind === 'plan-repair');
        this.repairs.push(feedback.diagnostic);
        return this.noWork(measured);
      },
    },
    agent: {
      execute: async (_session, milestone) => {
        this.activations.push(milestone.id);
        return { kind: 'completed', evidence: [] };
      },
    },
    verification: {
      assess: async () => ({
        kind: 'accepted',
        candidate: 'verified-candidate',
        criteria: [criterion.id],
        evidence: [],
      }),
    },
    delivery: {
      integrate: async () => ({ kind: 'merged', commit: 'staging-merge', evidence: [] }),
    },
  };

  /** Retry the logical task with the durable assessment from its original attempt. */
  replay(history: readonly TaskEvent[]) {
    const input = { directory: '.', goal: goals[0]!.body, standing: true };
    const services: WorkflowServices = {
      ...this.services,
      execution: {
        ...this.services.execution,
        admit: async () => ({ ...this.admit(input), history: () => history }),
      },
    };
    return new Workflow(services).run(input, { progress() {} }, signal);
  }

  /** Evaluate one complete goal round through the public Workflow entry point. */
  run() {
    return new Workflow(this.services).round('.', { progress() {} }, signal);
  }

  /** Expose earlier terminal results while a later goal still holds the project lane. */
  resumeWithHeldLane() {
    const services: WorkflowServices = {
      ...this.services,
      execution: {
        ...this.services.execution,
        round: () => ({
          id: 1,
          goals,
          receiptScoped: this.receiptScoped,
          completed: this.receiptScoped
            ? undefined
            : (_goal: StandingGoal, scope: string) =>
                completedScope(scope) ? retainedGoal : undefined,
          finish: () => this.complete(),
        }),
        admit: async (input) => {
          if (completedScope(input.scope ?? ''))
            return { kind: 'invalid', reason: 'Active goal: inspect', evidence: [] };
          if (input.scope === 'task:inventory')
            return {
              ...this.admit(input),
              childOutcome: (_goal: string, scope: string) =>
                completedScope(scope) ? retainedGoal : undefined,
            };
          return this.admit(input);
        },
      },
    };
    return new Workflow(services).round('.', { progress() {} }, signal);
  }

  /** Open engineering work on a green measure only when a concrete gap was observed. */
  private assess(session: TaskSession, measured?: StandingGoalEvidence) {
    assert(measured);
    assert.equal(measured.revision, 'current-staging');
    assert.deepEqual(measured.recentChanges, ['a previous goal merged on staging']);
    const goal = goals.find(({ body }) => body === session.goal);
    assert(goal);
    this.assessments.push(goal.id);
    if (this.greenGap && goal.id === 'checkpoint') return { kind: 'plan', plan: gapPlan };
    return this.noWork(measured);
  }

  /** Cite the exact measured evidence when the Director reports no work. */
  private noWork(measured?: StandingGoalEvidence) {
    assert(measured);
    return {
      kind: 'satisfied',
      summary: 'The requirements and measure hold',
      evidence: this.hasEvidence
        ? [{ path: 'fixture.ts', quote: 'Observable requirement covered' }]
        : [],
    };
  }

  /** Finish the observed round before allocating the next identity. */
  private complete() {
    this.completed.push(this.round++);
  }

  /** Record each admission and return a fixture with an accountable steward. */
  private admit(input: TaskInput): TaskSession {
    this.admissions.push(input);
    const capture = {
      project: {},
      source: { paths: ['fixture.ts'], read: () => 'Observable requirement covered' },
      components: {
        checkpoint: { id: 'checkpoint', owns: [], activities: { testing: { profile: 'profile' } } },
      },
    } as unknown as Capture;
    return { capture, goal: input.goal, record() {}, finish() {}, close() {} };
  }
}

const retainedGoal = {
  kind: 'satisfied' as const,
  commit: 'earlier-staging',
  summary: 'Available from the same round.',
  evidence: ['retained-goal.log'],
};

function completedScope(scope: string) {
  return ['round:1:checkpoint', 'round:1:ownership'].includes(scope);
}

test('a hosted inventory admits all goal runs as children of one retained root', async () => {
  const fixture = new RoundScenario(true, true, true);
  const round = await fixture.run();
  assert.equal(round.completed, true);
  assert.deepEqual(fixture.parents, [undefined, ...ids.map(() => 'Standing goal round 1')]);
  assert.equal(fixture.admissions[0]?.scope, 'task:inventory');
  assert.equal(round.goals[0]?.outcome.kind, 'merged');
});

test('a resumed hosted inventory reuses completed outcomes from its receipt children', async () => {
  const fixture = new RoundScenario(true, false, true);
  const outcome = await fixture.resumeWithHeldLane();
  assert.equal(outcome.completed, true);
  assert.deepEqual(fixture.assessments, ids.slice(2));
  assert.deepEqual(outcome.goals[0]?.outcome.evidence, ['retained-goal.log']);
});

test('the Director assesses all five goals afresh in priority order on each of three rounds', async () => {
  const fixture = new RoundScenario();
  for (const round of [1, 2, 3]) {
    const outcome = await fixture.run();
    assert(outcome.completed);
    assert.equal(outcome.round, round);
    assert.deepEqual(
      outcome.goals.map(({ id }) => id),
      ids,
    );
    assert(
      outcome.goals.every(({ outcome: result }) => result.kind === 'satisfied' && result.summary),
    );
  }
  assert.deepEqual(fixture.completed, [1, 2, 3]);
  assert.deepEqual(fixture.assessments, [...ids, ...ids, ...ids]);
  assert.deepEqual(fixture.activations, []);
  assert.equal(new Set(fixture.admissions.map(({ scope }) => scope)).size, 15);
});

test('a green suite can lead to engineering work when the Director sees a coverage gap', async () => {
  const fixture = new RoundScenario(true, true);
  const round = await fixture.run();
  assert(round.completed);
  assert.equal(round.goals[0]?.outcome.kind, 'merged');
  assert.deepEqual(fixture.activations, ['coverage-gap']);
  assert.deepEqual(fixture.assessments, ids);
});

test('missing evidence triggers repair and cannot satisfy a standing goal', async () => {
  const fixture = new RoundScenario(false);
  const round = await fixture.run();
  assert(!round.completed);
  assert.equal(round.goals[0]?.outcome.kind, 'blocked');
  assert.deepEqual(fixture.assessments, ['checkpoint']);
  assert.deepEqual(fixture.repairs, ['A standing goal assessment needs captured evidence']);
  assert.deepEqual(fixture.activations, []);
});

test('an interrupted round reuses a recorded Director assessment for its completed goal', async () => {
  const fixture = new RoundScenario();
  const assessment = {
    kind: 'satisfied' as const,
    commit: 'current-staging',
    summary: 'The Director inspected the captured revision.',
    evidence: ['checkpoint-tests.log'],
  };
  assert.deepEqual(await fixture.replay([{ assessment }]), assessment);
  assert.deepEqual(fixture.assessments, []);
});

test('an interrupted round reuses its completed check-only plan and assessment', async () => {
  const fixture = new RoundScenario();
  const assessment = {
    kind: 'satisfied' as const,
    commit: 'current-staging',
    summary: 'Independent review accepted checks on the unchanged staging tree.',
    evidence: ['checkpoint-tests.log'],
  };
  assert.deepEqual(await fixture.replay([{ plan: gapPlan }, { assessment }]), assessment);
  assert.deepEqual(fixture.activations, []);
});

test('a retained self-linked supplier resumes the same steward without replanning', async () => {
  const fixture = new RoundScenario();
  const id = gapPlan.milestones[0]!.id;
  const outcome = await fixture.replay([
    { plan: gapPlan },
    {
      activation: {
        milestone: id,
        owner: 'checkpoint',
        index: 1,
        step: 'testing',
        outcome: {
          kind: 'supplier',
          owner: 'checkpoint',
          milestone: id,
          reason: 'The earlier runtime acknowledged a self-link',
          evidence: ['retained-refusal'],
        },
      },
    },
  ]);
  assert.equal(outcome.kind, 'merged');
  assert.deepEqual(fixture.activations, [id]);
});

test('a standing round resumes the held later goal without admitting completed earlier goals', async () => {
  const fixture = new RoundScenario();
  const round = await fixture.resumeWithHeldLane();
  assert(round.completed);
  assert.equal(round.goals.length, 5);
  assert.deepEqual(round.goals[0]?.outcome.evidence, ['retained-goal.log']);
  assert.deepEqual(fixture.assessments, ['inspect', 'tests', 'delivery']);
  assert.deepEqual(
    fixture.admissions.map(({ scope }) => scope),
    ['round:1:inspect', 'round:1:tests', 'round:1:delivery'],
  );
});
