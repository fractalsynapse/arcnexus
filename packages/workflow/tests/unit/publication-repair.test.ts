import assert from 'node:assert/strict';
import test from 'node:test';
import type { Capture } from '../../../architecture/src/index.js';
import {
  PublicationCheckFailure,
  StagingBaseMoved,
  StagingCheckFailure,
} from '../../../delivery/src/index.js';
import { activities, type Milestone, type Plan } from '../../../direction/src/index.js';
import {
  StagingRepairRequired,
  Workflow,
  type TaskEvent,
  type TaskInput,
  type WorkflowServices,
} from '../../src/index.js';

export const suite = { owner: 'workflow', level: 'unit', tags: ['regression'] } as const;

/** Give each accepted contribution its complete ordered activity shape. */
function milestone(id: string): Milestone {
  return {
    id,
    owner: 'work',
    criteria: [{ id: 'behavior', description: 'The real checks pass' }],
    steps: activities.map((activity) => ({
      activity,
      ...(activity === 'implementation'
        ? { checklist: [{ id, criteria: ['behavior'], expected: 'Repair the observed behavior' }] }
        : { checklist: [], inapplicable: 'Outside this fixture contribution' }),
    })),
  };
}

/** Exercise the real task loop with observable publication, audit and correction seams. */
class PublicationScenario implements WorkflowServices {
  readonly calls: string[] = [];
  readonly events: TaskEvent[] = [];
  private readonly original = milestone('original');
  private readonly plan: Plan = {
    focus: {
      purpose: 'Deliver the goal',
      objectives: ['Pass the captured behavior checks'],
      constraints: ['Preserve ownership and original acceptance'],
    },
    milestones: [this.original],
  };
  private corrected = false;
  private observed = false;
  recoverExternal = false;
  private recovered = false;
  stale = false;
  landedFailure?: StagingCheckFailure;
  persistentLandedFailure = false;
  unchangedCorrection = false;
  stagingConflict = false;
  private refreshed = false;

  /** Select first publication, resumed publication or a genuine external hold. */
  constructor(
    private readonly resumed = false,
    private readonly external = false,
  ) {
    if (resumed)
      this.events.push(
        { plan: this.plan },
        { position: { completed: 1, activities: { original: 3 } } },
      );
  }

  /** Bind a generic owner without granting another component's write scope. */
  private capture(): Capture {
    return {
      project: {},
      source: { root: '.', revision: 'base' },
      components: {
        work: {
          id: 'work',
          purpose: 'Own the repair',
          owns: [],
          activities: {
            implementation: {
              role: 'work',
              profile: 'profile',
              instructions: '',
              operations: [],
              standards: [],
            },
          },
        },
      },
    } as unknown as Capture;
  }

  /** Invoke the public lifecycle and retain its exact final outcome. */
  run(planning?: TaskInput['planning']) {
    return new Workflow(this).run(
      { directory: '.', goal: 'Deliver the goal', planning },
      { progress() {} },
      new AbortController().signal,
    );
  }

  readonly execution: WorkflowServices['execution'] = {
    admit: async () => ({
      capture: this.capture(),
      goal: 'Deliver the goal',
      record: (event) => this.events.push(event),
      history: () => this.events,
      finish() {},
      close() {},
    }),
    refreshStaging: async (_session, expected, observed) => {
      assert.deepEqual([expected, observed], ['original-base', 'sibling-merge']);
      this.calls.push('refresh staging');
      this.refreshed = true;
    },
    prepareStagingCorrection: async (_session, landing) => {
      assert.equal(landing, this.landedFailure?.commit);
      this.calls.push('prepare landed repair');
      if (this.stagingConflict)
        throw new StagingRepairRequired(
          'Repair the staged text conflict',
          ['complete-staging.log'],
          'staged-conflict',
          [
            {
              owner: 'work',
              criterion: 'behavior',
              reason: 'Text conflict',
              evidence: ['complete-staging.log'],
            },
          ],
        );
      this.refreshed = true;
    },
    assemble: async () => ({
      digest: this.refreshed
        ? 'refreshed-tree'
        : this.corrected
          ? 'corrected-tree'
          : 'original-tree',
      evidence: [],
      unchanged: this.corrected && this.unchangedCorrection,
    }),
  };

  readonly direction: WorkflowServices['direction'] = {
    plan: async () => ({ kind: 'plan', plan: this.plan }),
    revise: async (_session, _plan, feedback) => {
      this.calls.push('direction');
      assert.equal(feedback.kind, 'rejection', JSON.stringify(feedback));
      if (this.landedFailure && feedback.kind === 'rejection')
        assert.deepEqual(feedback.findings[0]?.evidence, ['complete-staging.log']);
      return {
        kind: 'plan',
        plan: { ...this.plan, milestones: [this.original, milestone('correction')] },
      };
    },
  };

  readonly agent: WorkflowServices['agent'] = {
    execute: async (_session, selected) => {
      this.calls.push(selected.id);
      this.corrected ||= selected.id === 'correction';
      return { kind: 'completed', evidence: [] };
    },
  };

  readonly planner: WorkflowServices['planner'] = {
    propose: async () => this.plan,
    apply: async () => {
      this.calls.push('apply approved Planner bytes');
      return { kind: 'completed', evidence: [] };
    },
  };

  readonly verification: WorkflowServices['verification'] = {
    assess: async (_session, _plan, candidate) => this.assess(candidate.digest),
  };

  readonly delivery: WorkflowServices['delivery'] = {
    resume: async () => this.resume(),
    integrate: async () => this.publish(),
  };

  /** Expose a previously failed PR without inventing a successful publication. */
  private resume(): undefined {
    if (!this.resumed) return;
    this.calls.push('resume');
    this.fail();
  }

  /** Return new engineering evidence through the independent verdict boundary. */
  private async assess(candidate: string) {
    this.calls.push('review:' + candidate);
    if (this.observed && this.external && this.recoverExternal) this.recovered = true;
    if (this.observed && !this.corrected && !this.external)
      return {
        kind: 'rejected' as const,
        candidate,
        findings: [
          {
            owner: 'work',
            criterion: 'behavior',
            reason: 'Actual hosted assertion failed',
            evidence: ['complete-ci.log'],
          },
        ],
      };
    return {
      kind: 'accepted' as const,
      candidate,
      criteria: ['behavior'],
      evidence: ['complete-ci.log'],
    };
  }

  /** Keep one publication identity and expose only the corrected merge. */
  private async publish() {
    this.calls.push('publish');
    if (this.stale) {
      if (!this.refreshed) return this.fail();
    } else if (this.persistentLandedFailure || (!this.corrected && !this.recovered)) {
      this.fail();
    }
    return { kind: 'merged' as const, commit: 'staging', evidence: ['same-pr'] };
  }

  /** Model the typed actual failure after Delivery retained its complete diagnostics. */
  private fail(): never {
    if (this.stale) throw new StagingBaseMoved('staging', 'original-base', 'sibling-merge');
    if (this.landedFailure) throw this.landedFailure;
    this.observed = true;
    throw new PublicationCheckFailure(
      'Required check failed on the same PR',
      'original-tree',
      ['complete-ci.log'],
      'same-hosted-finding',
    );
  }
}

const failedLanding = new StagingCheckFailure(
  {
    commit: 'failed-landing',
    parent: 'original-parent',
    tree: 'original-tree',
    target: 'staging',
    issue: 'original-issue',
    receipt: 'original-receipt',
    review: 'original-review',
    policy: 'original-parent',
  },
  [{ id: 'repository-tests', status: 1, log: 'complete-staging.log' }],
  ['complete-staging.log'],
);

for (const resumed of [false, true]) {
  test(
    'WFL-17: landed staging failure reaches Direction before corrective review (resumed=' +
      resumed +
      ')',
    async () => {
      const scenario = new PublicationScenario(resumed);
      scenario.landedFailure = failedLanding;
      const outcome = await scenario.run();
      assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
      assert.deepEqual(scenario.calls, [
        ...(resumed ? ['resume'] : ['original', 'review:original-tree', 'publish']),
        'prepare landed repair',
        'direction',
        'correction',
        'review:refreshed-tree',
        'publish',
      ]);
      assert(
        scenario.events.some(
          (event) =>
            'stagingCorrection' in event &&
            event.stagingCorrection?.failure === failedLanding.identity,
        ),
      );
    },
  );
}

test('WFL-17: an unchanged staging failure holds after the first corrective publication', async () => {
  const scenario = new PublicationScenario();
  scenario.landedFailure = failedLanding;
  scenario.persistentLandedFailure = true;
  const result = await scenario.run();
  assert.deepEqual(result, {
    kind: 'blocked',
    resume: 'staging',
    reason: 'Staging checks repeated the same failure',
    evidence: ['complete-staging.log'],
  });
  assert.equal(scenario.calls.filter((call) => call === 'direction').length, 1);
});

test('WFL-17: a preparation conflict keeps its link to the landed failure', async () => {
  const scenario = new PublicationScenario();
  scenario.landedFailure = failedLanding;
  scenario.stagingConflict = true;
  assert.equal((await scenario.run()).kind, 'merged');
  assert(
    scenario.events.some(
      (event) =>
        'plan' in event &&
        event.stagingRepair === 'staged-conflict' &&
        event.stagingCorrection?.failure === failedLanding.identity,
    ),
  );
});

test('WFL-17: Plan applies the approved records once and delegates post-landing repair through normal steward work', async () => {
  const scenario = new PublicationScenario();
  scenario.landedFailure = failedLanding;
  assert.equal((await scenario.run('exploration')).kind, 'merged');
  assert.deepEqual(scenario.calls, [
    'apply approved Planner bytes',
    'review:original-tree',
    'publish',
    'prepare landed repair',
    'direction',
    'correction',
    'review:refreshed-tree',
    'publish',
  ]);
});

test('WFL-17: an unchanged corrective tree cannot verify a failed staging landing', async () => {
  const scenario = new PublicationScenario();
  scenario.landedFailure = failedLanding;
  scenario.unchangedCorrection = true;
  const result = await scenario.run();
  assert.equal(result.kind, 'blocked');
  assert.equal(scenario.calls.filter((call) => call === 'publish').length, 1);
});

test('hosted check failure returns through independent rejection and accountable correction', async () => {
  const scenario = new PublicationScenario();
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  assert.deepEqual(scenario.calls, [
    'original',
    'review:original-tree',
    'publish',
    'review:original-tree',
    'direction',
    'correction',
    'review:corrected-tree',
    'publish',
  ]);
});

test('resumed failed publication returns to ordinary preparation and correction', async () => {
  const scenario = new PublicationScenario(true);
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  assert.equal(scenario.calls[0], 'resume');
  assert.ok(scenario.calls.includes('correction'));
  assert.ok(!scenario.calls.includes('original'));
});

test('an accepted candidate with the same failed external gate holds without a publication loop', async () => {
  const scenario = new PublicationScenario(false, true);
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'blocked');
  assert.deepEqual(outcome.evidence, ['complete-ci.log']);
  assert.equal(scenario.calls.filter((call) => call === 'publish').length, 2);
  assert.ok(!scenario.calls.includes('direction'));
});

test('a changed external gate is reconciled and succeeds without changing the candidate', async () => {
  const scenario = new PublicationScenario(false, true);
  scenario.recoverExternal = true;
  const outcome = await scenario.run();
  assert.equal(outcome.kind, 'merged', JSON.stringify(outcome));
  assert.ok(!scenario.calls.includes('direction'));
  assert.deepEqual(scenario.calls, [
    'original',
    'review:original-tree',
    'publish',
    'review:original-tree',
    'publish',
  ]);
});

for (const resumed of [false, true]) {
  test('moved staging forces fresh independent review without replaying accepted work', async () => {
    const scenario = new PublicationScenario(resumed);
    scenario.stale = true;
    const outcome = await scenario.run();
    assert.deepEqual(outcome, { kind: 'merged', commit: 'staging', evidence: ['same-pr'] });
    assert.deepEqual(scenario.calls, [
      ...(resumed ? ['resume'] : ['original', 'review:original-tree', 'publish']),
      'refresh staging',
      'review:refreshed-tree',
      'publish',
    ]);
  });
}
